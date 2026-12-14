import { FormatType, Prisma, PublicationStatus, type PrismaClient } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { requireAdmin, requireAuth, requireCsrf } from "../auth/middleware.js";
import { HttpError } from "../errors.js";

// User suggestions (missing title / metadata correction) and admin moderation.
// Rule: a suggestion NEVER changes the catalogue by itself. Only an admin approval applies it,
// and an applied field is marked MANUALLY_VERIFIED so provider syncs cannot silently overwrite it.

const MAX_PENDING_PER_USER = 10;

const knownFormat = z
  .nativeEnum(FormatType)
  .refine((v) => v !== "UNKNOWN", "Choose a specific format");
const knownStatus = z
  .nativeEnum(PublicationStatus)
  .refine((v) => v !== "UNKNOWN", "Choose a specific status");
const shortText = z.string().trim().min(1).max(200);

const missingTitleData = z
  .object({
    mainTitle: shortText,
    alternativeTitles: z.array(shortText).max(10).optional(),
    formatType: knownFormat.optional(),
    synopsis: z.string().trim().min(1).max(5000).optional(),
    sourceUrl: z.string().url().max(500).optional(),
  })
  .strict();

const correctionData = z.discriminatedUnion("field", [
  z.object({ field: z.literal("mainTitle"), value: shortText }).strict(),
  z.object({ field: z.literal("originalTitle"), value: shortText }).strict(),
  z.object({ field: z.literal("synopsis"), value: z.string().trim().min(1).max(5000) }).strict(),
  z.object({ field: z.literal("formatType"), value: knownFormat }).strict(),
  z.object({ field: z.literal("publicationStatus"), value: knownStatus }).strict(),
]);

const reason = z.string().trim().min(1).max(1000).optional();

const createSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("MISSING_TITLE"), suggestedData: missingTitleData, reason }).strict(),
  z
    .object({
      type: z.literal("METADATA_CORRECTION"),
      titleId: z.string().uuid(),
      suggestedData: correctionData,
      reason,
    })
    .strict(),
]);

const decisionSchema = z
  .object({
    decision: z.enum(["APPROVE", "REJECT"]),
    decisionReason: z.string().trim().min(1).max(500).optional(),
    // Admin-edited version of the suggestion; same shape as the suggestion's own data.
    correctedData: z.unknown().optional(),
    // Missing titles: create even if a title with the same name exists.
    createNew: z.boolean().optional(),
  })
  .strict();

const listQuery = z.object({
  status: z.enum(["PENDING", "APPROVED", "REJECTED"]).default("PENDING"),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});

const publicSuggestion = (s: {
  id: string;
  type: string;
  titleId: string | null;
  suggestedData: Prisma.JsonValue;
  reason: string | null;
  reviewStatus: string;
  decisionReason: string | null;
  reviewedAt: Date | null;
  createdAt: Date;
}) => ({
  id: s.id,
  type: s.type,
  titleId: s.titleId,
  suggestedData: s.suggestedData,
  reason: s.reason,
  reviewStatus: s.reviewStatus,
  decisionReason: s.decisionReason,
  reviewedAt: s.reviewedAt,
  createdAt: s.createdAt,
});

/** Submitter-facing routes. The submitter always comes from the session. */
export function suggestionsRouter(prisma: PrismaClient) {
  const router = Router();
  router.use(requireAuth);

  router.post("/", requireCsrf, async (req, res, next) => {
    try {
      const body = createSchema.parse(req.body);
      const userId = req.auth!.user.id;
      if (body.type === "METADATA_CORRECTION") {
        const exists = await prisma.title.findUnique({
          where: { id: body.titleId },
          select: { id: true },
        });
        if (!exists) throw new HttpError(404, "TITLE_NOT_FOUND", "Title not found");
      }
      const pending = await prisma.titleSuggestion.count({
        where: { submittedByUserId: userId, reviewStatus: "PENDING" },
      });
      if (pending >= MAX_PENDING_PER_USER) {
        throw new HttpError(
          429,
          "TOO_MANY_PENDING",
          "Please wait for your pending suggestions to be reviewed",
        );
      }
      const created = await prisma.titleSuggestion.create({
        data: {
          type: body.type,
          submittedByUserId: userId,
          titleId: body.type === "METADATA_CORRECTION" ? body.titleId : null,
          suggestedData: body.suggestedData as Prisma.InputJsonValue,
          reason: body.reason ?? null,
        },
      });
      res.status(201).json({ suggestion: publicSuggestion(created) });
    } catch (err) {
      next(err);
    }
  });

  router.get("/mine", async (req, res, next) => {
    try {
      const rows = await prisma.titleSuggestion.findMany({
        where: { submittedByUserId: req.auth!.user.id },
        orderBy: { createdAt: "desc" },
        take: 50,
      });
      res.json({ results: rows.map(publicSuggestion) });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

/** Admin moderation. Lists show the submitter's display name only, never their email. */
export function adminSuggestionsRouter(prisma: PrismaClient) {
  const router = Router();
  router.use(requireAuth, requireAdmin);

  router.get("/", async (req, res, next) => {
    try {
      const q = listQuery.parse(req.query);
      const where = { reviewStatus: q.status };
      const [total, rows] = await Promise.all([
        prisma.titleSuggestion.count({ where }),
        prisma.titleSuggestion.findMany({
          where,
          orderBy: { createdAt: "asc" },
          skip: (q.page - 1) * q.pageSize,
          take: q.pageSize,
          include: {
            submittedBy: { select: { id: true, displayName: true } },
            title: { select: { id: true, mainTitle: true } },
          },
        }),
      ]);
      res.json({
        page: q.page,
        total,
        totalPages: Math.ceil(total / q.pageSize),
        results: rows.map((s) => ({
          ...publicSuggestion(s),
          submittedBy: s.submittedBy,
          title: s.title,
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  router.patch("/:id", requireCsrf, async (req, res, next) => {
    try {
      const id = z.string().uuid().safeParse(req.params.id);
      if (!id.success) throw new HttpError(404, "NOT_FOUND", "Suggestion not found");
      const body = decisionSchema.parse(req.body);
      const admin = req.auth!.user;

      const result = await prisma.$transaction(async (tx) => {
        const s = await tx.titleSuggestion.findUnique({ where: { id: id.data } });
        if (!s) throw new HttpError(404, "NOT_FOUND", "Suggestion not found");
        if (s.reviewStatus !== "PENDING") {
          throw new HttpError(409, "ALREADY_REVIEWED", "This suggestion has already been reviewed");
        }
        if (body.decision === "REJECT" && body.correctedData !== undefined) {
          throw new HttpError(400, "VALIDATION_ERROR", "A rejection cannot carry corrected data");
        }

        // Claim the suggestion first so two admins cannot both apply it.
        const claimed = await tx.titleSuggestion.updateMany({
          where: { id: s.id, reviewStatus: "PENDING" },
          data: {
            reviewStatus: body.decision === "APPROVE" ? "APPROVED" : "REJECTED",
            reviewedByUserId: admin.id,
            reviewedAt: new Date(),
            decisionReason: body.decisionReason ?? null,
          },
        });
        if (claimed.count === 0) {
          throw new HttpError(409, "ALREADY_REVIEWED", "This suggestion has already been reviewed");
        }

        if (body.decision === "APPROVE") {
          const markVerified = (fieldName: string, tid: string) =>
            tx.titleFieldState.upsert({
              where: { titleId_fieldName: { titleId: tid, fieldName } },
              create: {
                titleId: tid,
                fieldName,
                status: "MANUALLY_VERIFIED",
                verifiedByUserId: admin.id,
                verifiedAt: new Date(),
                note: `Applied from suggestion ${s.id}`,
              },
              update: {
                status: "MANUALLY_VERIFIED",
                verifiedByUserId: admin.id,
                verifiedAt: new Date(),
                note: `Applied from suggestion ${s.id}`,
                conflictValue: Prisma.DbNull,
                conflictProvider: null,
                conflictAt: null,
              },
            });
          const applied: unknown = body.correctedData ?? s.suggestedData;

          if (s.type === "MISSING_TITLE") {
            const data = missingTitleData.parse(applied);
            if (!body.createNew) {
              const dupes = await tx.title.findMany({
                where: { mainTitle: { equals: data.mainTitle, mode: "insensitive" } },
                select: { id: true, mainTitle: true },
                take: 5,
              });
              if (dupes.length > 0) {
                throw new HttpError(
                  409,
                  "DUPLICATE_TITLE",
                  "A title with this name already exists",
                  dupes,
                );
              }
            }
            const created = await tx.title.create({
              data: {
                mainTitle: data.mainTitle,
                synopsis: data.synopsis ?? null,
                formatType: data.formatType ?? "UNKNOWN",
                alternativeTitles: {
                  create: [...new Set(data.alternativeTitles ?? [])]
                    .filter((n) => n.toLowerCase() !== data.mainTitle.toLowerCase())
                    .map((name) => ({ name })),
                },
              },
            });
            for (const f of ["mainTitle", "synopsis", "formatType"] as const) {
              if (f === "mainTitle" || data[f] !== undefined) await markVerified(f, created.id);
            }
            await tx.titleSuggestion.update({ where: { id: s.id }, data: { titleId: created.id } });
          } else {
            if (!s.titleId) throw new HttpError(409, "TITLE_GONE", "The title no longer exists");
            const data = correctionData.parse(applied);
            const exists = await tx.title.findUnique({
              where: { id: s.titleId },
              select: { id: true },
            });
            if (!exists) throw new HttpError(409, "TITLE_GONE", "The title no longer exists");
            await tx.title.update({ where: { id: s.titleId }, data: { [data.field]: data.value } });
            await markVerified(data.field, s.titleId);
          }
          // Keep the submitted data as sent; record what the admin actually applied if it differs.
          if (body.correctedData !== undefined) {
            await tx.titleSuggestion.update({
              where: { id: s.id },
              data: {
                suggestedData: {
                  submitted: s.suggestedData,
                  adminApplied: applied,
                } as Prisma.InputJsonValue,
              },
            });
          }
        }
        return tx.titleSuggestion.findUniqueOrThrow({ where: { id: s.id } });
      });

      res.json({ suggestion: publicSuggestion(result) });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
