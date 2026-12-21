import { LibraryStatus, type Prisma, type PrismaClient } from "@prisma/client";
import { parseChapterLabel } from "@akashic/shared";
import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireCsrf } from "../auth/middleware.js";
import { HttpError } from "../errors.js";

// Personal library. The user id ALWAYS comes from the session; bodies are .strict() so
// userId / id / extra fields are rejected. Every query is scoped by userId, so another user's
// entry is indistinguishable from a missing one (404).

const status = z.nativeEnum(LibraryStatus);
const titleId = z.string().uuid();

// "12.5" and "Side Story 3" are both kept verbatim; a sort value exists only when numeric.
const progress = z
  .string()
  .nullable()
  .superRefine((v, ctx) => {
    if (v === null) return;
    try {
      parseChapterLabel(v);
    } catch (e) {
      ctx.addIssue({ code: "custom", message: (e as Error).message });
    }
  });

const addSchema = z
  .object({ titleId, status, isFavourite: z.boolean().optional(), progress: progress.optional() })
  .strict();

const patchSchema = z
  .object({
    status: status.optional(),
    isFavourite: z.boolean().optional(),
    progress: progress.optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, "Provide at least one field to update");

const listQuery = z.object({
  status: status.optional(),
  favourite: z.enum(["true"]).optional(),
  sort: z.enum(["recent", "title"]).default("recent"),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});

const include = {
  title: {
    select: {
      id: true,
      mainTitle: true,
      formatType: true,
      publicationStatus: true,
      coverReference: true,
    },
  },
} satisfies Prisma.UserLibraryEntryInclude;

type Entry = Prisma.UserLibraryEntryGetPayload<{ include: typeof include }>;

function present(e: Entry) {
  return {
    titleId: e.titleId,
    mainTitle: e.title.mainTitle,
    formatType: e.title.formatType,
    publicationStatus: e.title.publicationStatus,
    coverUrl: e.title.coverReference ? `/api/covers/${e.titleId}?size=256` : null,
    status: e.status,
    lastReadChapterLabel: e.lastReadChapterLabel,
    lastReadChapterSortValue: e.lastReadChapterSortValue?.toNumber() ?? null,
    startedAt: e.startedAt,
    completedAt: e.completedAt,
    lastProgressUpdatedAt: e.lastProgressUpdatedAt,
    isFavourite: e.isFavourite,
    updatedAt: e.updatedAt,
  };
}

/** Status-derived timestamps. Progress may move backwards; nothing here assumes it only grows. */
function statusDates(next: LibraryStatus, current: { startedAt: Date | null } | null, now: Date) {
  const startedAt = current?.startedAt ?? (next === "READING" || next === "COMPLETED" ? now : null);
  return { startedAt, completedAt: next === "COMPLETED" ? now : null };
}

function progressData(p: string | null | undefined, now: Date) {
  if (p === undefined) return {};
  if (p === null) {
    return {
      lastReadChapterLabel: null,
      lastReadChapterSortValue: null,
      lastProgressUpdatedAt: now,
    };
  }
  const parsed = parseChapterLabel(p);
  return {
    lastReadChapterLabel: parsed.label,
    lastReadChapterSortValue: parsed.sortValue,
    lastProgressUpdatedAt: now,
  };
}

export function libraryRouter(prisma: PrismaClient) {
  const router = Router();
  router.use(requireAuth);

  router.get("/", async (req, res, next) => {
    try {
      const q = listQuery.parse(req.query);
      const where: Prisma.UserLibraryEntryWhereInput = {
        userId: req.auth!.user.id,
        ...(q.status ? { status: q.status } : {}),
        ...(q.favourite ? { isFavourite: true } : {}),
      };
      const orderBy: Prisma.UserLibraryEntryOrderByWithRelationInput[] =
        q.sort === "title"
          ? [{ title: { mainTitle: "asc" } }, { id: "asc" }]
          : [{ updatedAt: "desc" }, { id: "asc" }];
      const [total, rows] = await Promise.all([
        prisma.userLibraryEntry.count({ where }),
        prisma.userLibraryEntry.findMany({
          where,
          orderBy,
          skip: (q.page - 1) * q.pageSize,
          take: q.pageSize,
          include,
        }),
      ]);
      res.json({
        page: q.page,
        pageSize: q.pageSize,
        total,
        totalPages: Math.ceil(total / q.pageSize),
        results: rows.map(present),
      });
    } catch (err) {
      next(err);
    }
  });

  // Continue Reading: READING entries, most recent progress first (entries never updated sort last).
  router.get("/continue", async (req, res, next) => {
    try {
      const rows = await prisma.userLibraryEntry.findMany({
        where: { userId: req.auth!.user.id, status: "READING" },
        orderBy: [
          { lastProgressUpdatedAt: { sort: "desc", nulls: "last" } },
          { updatedAt: "desc" },
        ],
        take: 10,
        include,
      });
      res.json({ results: rows.map(present) });
    } catch (err) {
      next(err);
    }
  });

  router.get("/:titleId", async (req, res, next) => {
    try {
      const id = titleId.safeParse(req.params.titleId);
      if (!id.success) throw new HttpError(404, "NOT_FOUND", "Library entry not found");
      const entry = await prisma.userLibraryEntry.findUnique({
        where: { userId_titleId: { userId: req.auth!.user.id, titleId: id.data } },
        include,
      });
      if (!entry) throw new HttpError(404, "NOT_FOUND", "Library entry not found");
      res.json({ entry: present(entry) });
    } catch (err) {
      next(err);
    }
  });

  router.post("/", requireCsrf, async (req, res, next) => {
    try {
      const body = addSchema.parse(req.body);
      const userId = req.auth!.user.id;
      if (!(await prisma.title.findUnique({ where: { id: body.titleId }, select: { id: true } }))) {
        throw new HttpError(404, "TITLE_NOT_FOUND", "Title not found");
      }
      if (
        await prisma.userLibraryEntry.findUnique({
          where: { userId_titleId: { userId, titleId: body.titleId } },
        })
      ) {
        throw new HttpError(409, "ALREADY_IN_LIBRARY", "Title is already in your library");
      }
      const now = new Date();
      const entry = await prisma.userLibraryEntry
        .create({
          data: {
            userId,
            titleId: body.titleId,
            status: body.status,
            isFavourite: body.isFavourite ?? false,
            ...statusDates(body.status, null, now),
            ...progressData(body.progress, now),
          },
          include,
        })
        .catch((e: { code?: string }) => {
          // Concurrent double-add: the (userId, titleId) unique constraint is the final guard.
          if (e.code === "P2002")
            throw new HttpError(409, "ALREADY_IN_LIBRARY", "Title is already in your library");
          throw e;
        });
      res.status(201).json({ entry: present(entry) });
    } catch (err) {
      next(err);
    }
  });

  router.patch("/:titleId", requireCsrf, async (req, res, next) => {
    try {
      const id = titleId.safeParse(req.params.titleId);
      if (!id.success) throw new HttpError(404, "NOT_FOUND", "Library entry not found");
      const body = patchSchema.parse(req.body);
      const userId = req.auth!.user.id;
      const current = await prisma.userLibraryEntry.findUnique({
        where: { userId_titleId: { userId, titleId: id.data } },
      });
      if (!current) throw new HttpError(404, "NOT_FOUND", "Library entry not found");
      const now = new Date();
      const statusChanged = body.status !== undefined && body.status !== current.status;
      const entry = await prisma.userLibraryEntry.update({
        where: { userId_titleId: { userId, titleId: id.data } },
        data: {
          ...(body.isFavourite !== undefined ? { isFavourite: body.isFavourite } : {}),
          ...(statusChanged
            ? { status: body.status, ...statusDates(body.status!, current, now) }
            : {}),
          ...progressData(body.progress, now),
        },
        include,
      });
      res.json({ entry: present(entry) });
    } catch (err) {
      next(err);
    }
  });

  router.delete("/:titleId", requireCsrf, async (req, res, next) => {
    try {
      const id = titleId.safeParse(req.params.titleId);
      if (!id.success) throw new HttpError(404, "NOT_FOUND", "Library entry not found");
      const { count } = await prisma.userLibraryEntry.deleteMany({
        where: { userId: req.auth!.user.id, titleId: id.data },
      });
      if (count === 0) throw new HttpError(404, "NOT_FOUND", "Library entry not found");
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  });

  return router;
}

// Shared with the extension routes so both present a library entry identically.
export { include as libraryInclude, present as presentLibraryEntry };
