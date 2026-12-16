import { FormatType, PublicationStatus, type PrismaClient } from "@prisma/client";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { HttpError } from "../errors.js";
import type { Embedder } from "../storyFinder/embedder.js";
import { searchStories, type Thresholds } from "../storyFinder/search.js";
import { tokenize } from "../storyFinder/text.js";

export interface StoryFinderOptions {
  embedder?: Embedder;
  thresholds?: Thresholds;
  rateLimitMax?: number;
}

const names = z.array(z.string().trim().min(1).max(60)).max(10).default([]);

const searchSchema = z
  .object({
    description: z
      .string()
      .max(1000)
      .transform((s) => s.replace(/\s+/g, " ").trim())
      .optional(),
    genres: names,
    subgenres: names,
    themes: names,
    format: z.nativeEnum(FormatType).optional(),
    status: z.nativeEnum(PublicationStatus).optional(),
    limit: z.number().int().min(1).max(20).default(10),
  })
  .strict();

// Public (the catalogue is public) but rate-limited, since each search may run a model.
export function storyFinderRouter(prisma: PrismaClient, opts: StoryFinderOptions = {}) {
  const router = Router();
  router.use(
    rateLimit({
      windowMs: 60_000,
      limit: opts.rateLimitMax ?? 30,
      standardHeaders: true,
      legacyHeaders: false,
      message: {
        error: { code: "RATE_LIMITED", message: "Too many searches. Please wait a moment." },
      },
    }),
  );

  router.post("/search", async (req, res, next) => {
    try {
      const body = searchSchema.parse(req.body);
      const hasDescription = !!body.description && tokenize(body.description).length > 0;
      const hasFacet =
        body.genres.length + body.subgenres.length + body.themes.length > 0 ||
        !!body.format ||
        !!body.status;
      if (!hasDescription && !hasFacet) {
        throw new HttpError(
          400,
          "EMPTY_QUERY",
          "Describe something you remember about the story, or pick at least one filter.",
        );
      }
      const result = await searchStories(
        { prisma, embedder: opts.embedder, thresholds: opts.thresholds },
        {
          description: hasDescription ? body.description : undefined,
          genres: body.genres,
          subgenres: body.subgenres,
          themes: body.themes,
          format: body.format,
          status: body.status,
          limit: body.limit,
        },
      );
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // Curated taxonomy for the page's filter controls.
  router.get("/filters", async (_req, res, next) => {
    try {
      const [genres, subgenres, themes] = await Promise.all([
        prisma.genre.findMany({ orderBy: { name: "asc" }, select: { name: true } }),
        prisma.subgenre.findMany({
          orderBy: [{ genre: { name: "asc" } }, { name: "asc" }],
          select: { name: true, genre: { select: { name: true } } },
        }),
        prisma.storyTheme.findMany({ orderBy: { name: "asc" }, select: { name: true } }),
      ]);
      res.json({
        genres: genres.map((g) => g.name),
        subgenres: subgenres.map((s) => ({ name: s.name, genre: s.genre.name })),
        themes: themes.map((t) => t.name),
        formats: Object.values(FormatType).filter((f) => f !== "UNKNOWN"),
        statuses: Object.values(PublicationStatus).filter((s) => s !== "UNKNOWN"),
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
