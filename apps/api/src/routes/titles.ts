import { FormatType, PublicationStatus, type Prisma, type PrismaClient } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { HttpError } from "../errors.js";

// Public catalogue reads. Provider data is always returned per provider and labelled; scores are
// never averaged or merged. Covers are referenced by our proxy URL only (docs/data-sources.md).

const PROVIDER_LABEL = { MANGADEX: "MangaDex", MYANIMELIST: "MyAnimeList" } as const;

const list = z.preprocess(
  (v) => (v === undefined ? [] : Array.isArray(v) ? v : [v]),
  z.array(z.string().trim().min(1).max(60)).max(10),
);

const listQuery = z.object({
  q: z.string().trim().min(1).max(100).optional(),
  genre: list,
  subgenre: list,
  theme: list,
  format: z.nativeEnum(FormatType).optional(),
  status: z.nativeEnum(PublicationStatus).optional(),
  sort: z.enum(["title", "recent", "updated"]).default("title"),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});

const SORTS: Record<string, Prisma.TitleOrderByWithRelationInput[]> = {
  title: [{ mainTitle: "asc" }, { id: "asc" }],
  recent: [{ createdAt: "desc" }, { id: "asc" }],
  updated: [{ updatedAt: "desc" }, { id: "asc" }],
};

const num = (d: { toNumber(): number } | null) => (d ? d.toNumber() : null);

export function titlesRouter(prisma: PrismaClient) {
  const router = Router();

  router.get("/titles", async (req, res, next) => {
    try {
      const q = listQuery.parse(req.query);
      const and: Prisma.TitleWhereInput[] = [];
      if (q.q) {
        // Prisma passes `contains` to LIKE unescaped, so escape wildcard characters ourselves.
        const contains = { contains: q.q.replace(/[\\%_]/g, "\\$&"), mode: "insensitive" as const };
        and.push({
          OR: [
            { mainTitle: contains },
            { originalTitle: contains },
            { alternativeTitles: { some: { name: contains } } },
          ],
        });
      }
      // Repeated filters are ANDed: a title must match every selected genre / theme.
      for (const name of q.genre) and.push({ genres: { some: { genre: { name } } } });
      for (const name of q.subgenre) and.push({ subgenres: { some: { subgenre: { name } } } });
      for (const name of q.theme) and.push({ storyThemes: { some: { storyTheme: { name } } } });
      if (q.format) and.push({ formatType: q.format });
      if (q.status) and.push({ publicationStatus: q.status });
      const where: Prisma.TitleWhereInput = and.length ? { AND: and } : {};

      const [total, rows] = await Promise.all([
        prisma.title.count({ where }),
        prisma.title.findMany({
          where,
          orderBy: SORTS[q.sort],
          skip: (q.page - 1) * q.pageSize,
          take: q.pageSize,
          select: {
            id: true,
            mainTitle: true,
            formatType: true,
            publicationStatus: true,
            coverReference: true,
            genres: { select: { genre: { select: { name: true } } } },
          },
        }),
      ]);

      res.json({
        page: q.page,
        pageSize: q.pageSize,
        total,
        totalPages: Math.ceil(total / q.pageSize),
        results: rows.map((t) => ({
          id: t.id,
          mainTitle: t.mainTitle,
          formatType: t.formatType,
          publicationStatus: t.publicationStatus,
          genres: t.genres.map((g) => g.genre.name).sort(),
          coverUrl: t.coverReference ? `/api/covers/${t.id}?size=256` : null,
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  router.get("/titles/:id", async (req, res, next) => {
    try {
      const id = z.string().uuid().safeParse(req.params.id);
      if (!id.success) throw new HttpError(404, "NOT_FOUND", "Title not found");
      const t = await prisma.title.findUnique({
        where: { id: id.data },
        include: {
          alternativeTitles: { orderBy: { name: "asc" } },
          creators: { include: { creator: true } },
          genres: { include: { genre: true } },
          subgenres: { include: { subgenre: { include: { genre: true } } } },
          storyThemes: { include: { storyTheme: true } },
          mappings: true,
          providerData: true,
          availability: true,
        },
      });
      if (!t) throw new HttpError(404, "NOT_FOUND", "Title not found");

      res.json({
        id: t.id,
        mainTitle: t.mainTitle,
        originalTitle: t.originalTitle,
        synopsis: t.synopsis,
        storyDescription: t.storyDescription,
        formatType: t.formatType,
        publicationStatus: t.publicationStatus,
        originLanguage: t.originLanguage,
        originCountry: t.originCountry,
        publicationStartDate: t.publicationStartDate,
        publicationEndDate: t.publicationEndDate,
        coverUrl: t.coverReference ? `/api/covers/${t.id}?size=512` : null,
        alternativeTitles: t.alternativeTitles.map((a) => ({ name: a.name, language: a.language })),
        creators: t.creators.map((c) => ({ name: c.creator.name, role: c.role })),
        genres: t.genres.map((g) => g.genre.name).sort(),
        subgenres: t.subgenres.map((s) => ({
          name: s.subgenre.name,
          genre: s.subgenre.genre.name,
        })),
        themes: t.storyThemes.map((s) => s.storyTheme.name).sort(),
        // One entry per provider, each labelled; never combined.
        providerScores: t.providerData.map((p) => ({
          provider: p.provider,
          source: PROVIDER_LABEL[p.provider],
          score: num(p.score),
          scoreCount: p.scoreCount,
          reportedChapterCount: p.reportedChapterCount,
          reportedStatus: p.reportedStatus,
          retrievedAt: p.retrievedAt,
        })),
        // What each source has indexed; not an official release count.
        chapterAvailability: t.availability.map((a) => ({
          provider: a.provider,
          source: PROVIDER_LABEL[a.provider],
          language: a.language,
          indexedChapterCount: a.indexedChapterCount,
          latestIndexedChapterLabel: a.latestIndexedChapterLabel,
          retrievedAt: a.retrievedAt,
        })),
        sources: t.mappings.map((m) => ({
          provider: m.provider,
          source: PROVIDER_LABEL[m.provider],
          url: m.externalUrl,
          lastSyncedAt: m.lastSyncedAt,
        })),
        coverSource: t.coverReference ? "MangaDex" : null,
      });
    } catch (err) {
      next(err);
    }
  });

  router.get("/genres", async (_req, res, next) => {
    try {
      const genres = await prisma.genre.findMany({
        orderBy: { name: "asc" },
        select: { name: true },
      });
      res.json({ genres: genres.map((g) => g.name) });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
