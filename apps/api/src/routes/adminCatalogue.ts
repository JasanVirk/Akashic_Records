import { FormatType, Prisma, PublicationStatus, type PrismaClient } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { requireAdmin, requireAuth, requireCsrf } from "../auth/middleware.js";
import { HttpError } from "../errors.js";

// Admin catalogue manager: find titles, see where each field came from, correct a field by hand
// and settle disagreements between a verified value and a later provider value.
// Editing marks the field MANUALLY_VERIFIED, so provider syncs keep the admin's value and record
// their own as a conflict instead (see catalogue/ingest.ts).

const shortText = z.string().trim().min(1).max(200);

const fieldEdit = z.discriminatedUnion("field", [
  z.object({ field: z.literal("mainTitle"), value: shortText }).strict(),
  z.object({ field: z.literal("originalTitle"), value: shortText }).strict(),
  z.object({ field: z.literal("synopsis"), value: z.string().trim().min(1).max(5000) }).strict(),
  z.object({ field: z.literal("formatType"), value: z.nativeEnum(FormatType) }).strict(),
  z.object({ field: z.literal("publicationStatus"), value: z.nativeEnum(PublicationStatus) }).strict(),
]);
type FieldEdit = z.infer<typeof fieldEdit>;

const EDITABLE = ["mainTitle", "originalTitle", "synopsis", "formatType", "publicationStatus"] as const;

const listQuery = z.object({
  q: z.string().trim().max(100).optional(),
  conflicts: z.enum(["true"]).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});

const resolveSchema = z
  .object({ field: z.enum(EDITABLE), resolution: z.enum(["keep", "accept"]) })
  .strict();

const uuid = z.string().uuid();

export function adminCatalogueRouter(prisma: PrismaClient) {
  const router = Router();
  router.use(requireAuth, requireAdmin);

  router.get("/", async (req, res, next) => {
    try {
      const q = listQuery.parse(req.query);
      const where: Prisma.TitleWhereInput = {
        ...(q.q
          ? {
              OR: [
                { mainTitle: { contains: q.q, mode: "insensitive" } },
                { alternativeTitles: { some: { name: { contains: q.q, mode: "insensitive" } } } },
              ],
            }
          : {}),
        ...(q.conflicts ? { fieldStates: { some: { conflictAt: { not: null } } } } : {}),
      };
      const [total, rows] = await Promise.all([
        prisma.title.count({ where }),
        prisma.title.findMany({
          where,
          orderBy: [{ mainTitle: "asc" }, { id: "asc" }],
          skip: (q.page - 1) * q.pageSize,
          take: q.pageSize,
          select: {
            id: true,
            mainTitle: true,
            formatType: true,
            publicationStatus: true,
            synopsis: true,
            mappings: { select: { provider: true } },
            fieldStates: { select: { status: true, conflictAt: true } },
          },
        }),
      ]);
      res.json({
        page: q.page,
        total,
        totalPages: Math.ceil(total / q.pageSize),
        results: rows.map((t) => ({
          id: t.id,
          mainTitle: t.mainTitle,
          formatType: t.formatType,
          publicationStatus: t.publicationStatus,
          hasSynopsis: !!t.synopsis,
          sources: [...new Set(t.mappings.map((m) => m.provider))],
          verifiedFields: t.fieldStates.filter((s) => s.status === "MANUALLY_VERIFIED").length,
          openConflicts: t.fieldStates.filter((s) => s.conflictAt !== null).length,
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  async function detail(id: string) {
    const t = await prisma.title.findUnique({
      where: { id },
      include: {
        mappings: true,
        fieldStates: true,
        alternativeTitles: { select: { name: true, language: true } },
        _count: { select: { libraryEntries: true } },
      },
    });
    if (!t) throw new HttpError(404, "NOT_FOUND", "Title not found");
    const states = new Map(t.fieldStates.map((s) => [s.fieldName, s]));
    return {
      id: t.id,
      alternativeTitles: t.alternativeTitles,
      libraryEntries: t._count.libraryEntries,
      sources: t.mappings.map((m) => ({
        provider: m.provider,
        externalId: m.externalId,
        externalUrl: m.externalUrl,
        lastSyncedAt: m.lastSyncedAt,
      })),
      fields: EDITABLE.map((name) => {
        const s = states.get(name);
        return {
          field: name,
          value: t[name],
          status: s?.status ?? "CURRENT",
          provider: s?.provider ?? null,
          verifiedAt: s?.verifiedAt ?? null,
          conflict:
            s?.conflictAt != null
              ? { value: s.conflictValue, provider: s.conflictProvider, at: s.conflictAt }
              : null,
        };
      }),
    };
  }

  router.get("/:id", async (req, res, next) => {
    try {
      const id = uuid.safeParse(req.params.id);
      if (!id.success) throw new HttpError(404, "NOT_FOUND", "Title not found");
      res.json(await detail(id.data));
    } catch (err) {
      next(err);
    }
  });

  router.patch("/:id", requireCsrf, async (req, res, next) => {
    try {
      const id = uuid.safeParse(req.params.id);
      if (!id.success) throw new HttpError(404, "NOT_FOUND", "Title not found");
      const edit = fieldEdit.parse(req.body);
      const admin = req.auth!.user;
      await prisma.$transaction(async (tx) => {
        if (!(await tx.title.findUnique({ where: { id: id.data }, select: { id: true } }))) {
          throw new HttpError(404, "NOT_FOUND", "Title not found");
        }
        await tx.title.update({ where: { id: id.data }, data: { [edit.field]: edit.value } });
        await tx.titleFieldState.upsert({
          where: { titleId_fieldName: { titleId: id.data, fieldName: edit.field } },
          create: {
            titleId: id.data,
            fieldName: edit.field,
            status: "MANUALLY_VERIFIED",
            verifiedByUserId: admin.id,
            verifiedAt: new Date(),
            note: "Edited by an admin",
          },
          update: {
            status: "MANUALLY_VERIFIED",
            verifiedByUserId: admin.id,
            verifiedAt: new Date(),
            note: "Edited by an admin",
            conflictValue: Prisma.DbNull,
            conflictProvider: null,
            conflictAt: null,
          },
        });
      });
      res.json(await detail(id.data));
    } catch (err) {
      next(err);
    }
  });

  // Settle a provider/verified disagreement: keep the verified value, or take the provider's.
  router.post("/:id/resolve-conflict", requireCsrf, async (req, res, next) => {
    try {
      const id = uuid.safeParse(req.params.id);
      if (!id.success) throw new HttpError(404, "NOT_FOUND", "Title not found");
      const body = resolveSchema.parse(req.body);
      const admin = req.auth!.user;
      await prisma.$transaction(async (tx) => {
        const state = await tx.titleFieldState.findUnique({
          where: { titleId_fieldName: { titleId: id.data, fieldName: body.field } },
        });
        if (!state || state.conflictAt === null) {
          throw new HttpError(404, "NO_CONFLICT", "There is no open conflict on this field");
        }
        if (body.resolution === "accept") {
          const parsed = fieldEdit.safeParse({ field: body.field, value: state.conflictValue });
          if (!parsed.success) {
            throw new HttpError(400, "INVALID_CONFLICT_VALUE", "The provider value cannot be applied");
          }
          const edit: FieldEdit = parsed.data;
          await tx.title.update({ where: { id: id.data }, data: { [edit.field]: edit.value } });
          await tx.titleFieldState.update({
            where: { id: state.id },
            data: {
              status: "CURRENT",
              provider: state.conflictProvider,
              verifiedByUserId: null,
              verifiedAt: null,
              note: `Provider value accepted by an admin`,
              conflictValue: Prisma.DbNull,
              conflictProvider: null,
              conflictAt: null,
            },
          });
        } else {
          await tx.titleFieldState.update({
            where: { id: state.id },
            data: {
              verifiedByUserId: admin.id,
              verifiedAt: new Date(),
              conflictValue: Prisma.DbNull,
              conflictProvider: null,
              conflictAt: null,
            },
          });
        }
      });
      res.json(await detail(id.data));
    } catch (err) {
      next(err);
    }
  });

  return router;
}
