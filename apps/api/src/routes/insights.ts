import type { LibraryStatus, PrismaClient } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../auth/middleware.js";

// Recommendations and stats for the signed-in user. Both are derived only from that user's own
// library and the catalogue's genres / themes; no provider scores are used or combined, and
// nothing here is learned or hidden: every recommendation lists the reasons it was made.

// How much each library status says about taste.
const STATUS_WEIGHT: Record<LibraryStatus, number> = {
  READING: 1,
  COMPLETED: 1,
  PLAN_TO_READ: 0.5,
  ON_HOLD: 0.25,
  DROPPED: -1,
};
const FAVOURITE_BONUS = 1.5;
const CANDIDATE_LIMIT = 500;
const REASON_TAGS = 3;

const recQuery = z.object({ limit: z.coerce.number().int().min(1).max(30).default(12) });

const entryInclude = {
  title: {
    select: {
      id: true,
      mainTitle: true,
      genres: { select: { genre: { select: { name: true } } } },
      storyThemes: { select: { storyTheme: { select: { name: true } } } },
    },
  },
} as const;

const tagsOf = (t: {
  genres: { genre: { name: string } }[];
  storyThemes: { storyTheme: { name: string } }[];
}) => [...t.genres.map((g) => g.genre.name), ...t.storyThemes.map((s) => s.storyTheme.name)];

export function insightsRouter(prisma: PrismaClient) {
  const router = Router();
  router.use(requireAuth);

  router.get("/recommendations", async (req, res, next) => {
    try {
      const { limit } = recQuery.parse(req.query);
      const userId = req.auth!.user.id;
      const entries = await prisma.userLibraryEntry.findMany({
        where: { userId },
        include: entryInclude,
      });

      // Taste profile: tag -> weight. Dropped titles count against their tags.
      const profile = new Map<string, number>();
      const favourites: { title: string; tags: Set<string> }[] = [];
      for (const e of entries) {
        const tags = tagsOf(e.title);
        const w =
          STATUS_WEIGHT[e.status] + (e.isFavourite && e.status !== "DROPPED" ? FAVOURITE_BONUS : 0);
        for (const tag of tags) profile.set(tag, (profile.get(tag) ?? 0) + w);
        if (e.isFavourite && e.status !== "DROPPED") {
          favourites.push({ title: e.title.mainTitle, tags: new Set(tags) });
        }
      }
      const liked = [...profile].filter(([, w]) => w > 0).map(([tag]) => tag);
      if (liked.length === 0) {
        res.json({
          results: [],
          notice:
            "Add titles you are reading or have finished, with genres, to get recommendations.",
        });
        return;
      }

      const candidates = await prisma.title.findMany({
        where: {
          libraryEntries: { none: { userId } },
          OR: [
            { genres: { some: { genre: { name: { in: liked } } } } },
            { storyThemes: { some: { storyTheme: { name: { in: liked } } } } },
          ],
        },
        select: {
          id: true,
          mainTitle: true,
          formatType: true,
          publicationStatus: true,
          coverReference: true,
          genres: { select: { genre: { select: { name: true } } } },
          storyThemes: { select: { storyTheme: { select: { name: true } } } },
        },
        orderBy: { id: "asc" },
        take: CANDIDATE_LIMIT,
      });

      const scored = candidates
        .map((c) => {
          const tags = tagsOf(c);
          let score = 0;
          const matched: { tag: string; w: number }[] = [];
          for (const tag of tags) {
            const w = profile.get(tag) ?? 0;
            score += w;
            if (w > 0) matched.push({ tag, w });
          }
          matched.sort((a, b) => b.w - a.w || a.tag.localeCompare(b.tag));
          return { c, tags: new Set(tags), score, matched };
        })
        .filter((s) => s.score > 0 && s.matched.length > 0)
        .sort(
          (a, b) =>
            b.score - a.score ||
            a.c.mainTitle.localeCompare(b.c.mainTitle) ||
            a.c.id.localeCompare(b.c.id),
        )
        .slice(0, limit);

      res.json({
        results: scored.map(({ c, tags, matched }) => {
          const reasons = [
            `Matches your interest in ${matched
              .slice(0, REASON_TAGS)
              .map((m) => m.tag)
              .join(", ")}`,
          ];
          let best: { title: string; shared: number } | null = null;
          for (const f of favourites) {
            const shared = [...f.tags].filter((t) => tags.has(t)).length;
            if (shared > 0 && (!best || shared > best.shared)) best = { title: f.title, shared };
          }
          if (best) reasons.push(`Shares tags with your favourite "${best.title}"`);
          return {
            id: c.id,
            mainTitle: c.mainTitle,
            formatType: c.formatType,
            publicationStatus: c.publicationStatus,
            coverUrl: c.coverReference ? `/api/covers/${c.id}?size=256` : null,
            matchedTags: matched.map((m) => m.tag),
            reasons,
          };
        }),
      });
    } catch (err) {
      next(err);
    }
  });

  // Plain counts of what is in the library. No "chapters read" total: progress is a free-form
  // label (e.g. "Side Story 3"), so only entries with a progress label are counted.
  router.get("/stats", async (req, res, next) => {
    try {
      const entries = await prisma.userLibraryEntry.findMany({
        where: { userId: req.auth!.user.id },
        include: {
          title: {
            select: { formatType: true, genres: { select: { genre: { select: { name: true } } } } },
          },
        },
      });
      const byStatus: Record<string, number> = {
        READING: 0,
        COMPLETED: 0,
        PLAN_TO_READ: 0,
        ON_HOLD: 0,
        DROPPED: 0,
      };
      const byFormat: Record<string, number> = {};
      const genreCounts = new Map<string, number>();
      let favourites = 0;
      let withProgress = 0;
      for (const e of entries) {
        byStatus[e.status] = (byStatus[e.status] ?? 0) + 1;
        byFormat[e.title.formatType] = (byFormat[e.title.formatType] ?? 0) + 1;
        if (e.isFavourite) favourites++;
        if (e.lastReadChapterLabel) withProgress++;
        for (const g of e.title.genres)
          genreCounts.set(g.genre.name, (genreCounts.get(g.genre.name) ?? 0) + 1);
      }
      const topGenres = [...genreCounts]
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
        .slice(0, 5);
      res.json({ total: entries.length, byStatus, byFormat, favourites, withProgress, topGenres });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
