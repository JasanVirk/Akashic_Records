import type { PrismaClient } from "@prisma/client";
import { Router } from "express";
import { requireAdmin, requireAuth, requireCsrf } from "../auth/middleware.js";
import type { Embedder } from "../storyFinder/embedder.js";
import { embedPending, refreshRepresentations } from "../storyFinder/indexer.js";

// Admin-triggered indexing: makes newly imported or edited titles searchable in Story Finder.
// It is the same work as `npm run story:index`, bounded per call so one request stays short.
const MAX_PER_CALL = 200;

export function adminStoryFinderRouter(prisma: PrismaClient, embedder?: Embedder) {
  const router = Router();
  router.use(requireAuth, requireAdmin);

  router.post("/reindex", requireCsrf, async (_req, res, next) => {
    try {
      const representations = await refreshRepresentations(prisma);
      let embedded = 0;
      let note: string | null = null;
      if (embedder) {
        try {
          embedded = (await embedPending(prisma, embedder, { limit: MAX_PER_CALL })).embedded;
        } catch (err) {
          console.error(
            "Story Finder reindex failed:",
            err instanceof Error ? err.message : "unknown",
          );
          note =
            "The embedding model could not run. Representations were updated; try again later.";
        }
      } else {
        note = "Embeddings are turned off, so only keyword search will see the new titles.";
      }
      let pendingEmbeddings: number | null = null;
      if (embedder) {
        const [row] = await prisma.$queryRaw<{ pending: number }[]>`
          SELECT count(*)::int AS pending FROM titles
          WHERE story_representation IS NOT NULL
            AND (embedding IS NULL OR embedding_model IS DISTINCT FROM ${embedder.model})`;
        pendingEmbeddings = row?.pending ?? 0;
      }
      res.json({ representations, embedded, pendingEmbeddings, note });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
