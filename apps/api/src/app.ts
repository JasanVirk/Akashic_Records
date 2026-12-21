import type { PrismaClient } from "@prisma/client";
import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import { loadSession } from "./auth/middleware.js";
import { config } from "./config.js";
import { errorHandler } from "./errors.js";
import { authRouter, type AuthRouteOptions } from "./routes/auth.js";
import { adminProvidersRouter, type ProviderAdapters } from "./routes/adminProviders.js";
import { coversRouter, type CoverOptions } from "./routes/covers.js";
import { insightsRouter } from "./routes/insights.js";
import { extensionRouter } from "./routes/extension.js";
import { libraryRouter } from "./routes/library.js";
import { libraryTransferRouter } from "./routes/libraryTransfer.js";
import { adminCatalogueRouter } from "./routes/adminCatalogue.js";
import { adminStoryFinderRouter } from "./routes/adminStoryFinder.js";
import { adminSuggestionsRouter, suggestionsRouter } from "./routes/suggestions.js";
import { storyFinderRouter, type StoryFinderOptions } from "./routes/storyFinder.js";
import { titlesRouter } from "./routes/titles.js";
import { usersRouter } from "./routes/users.js";

export interface AppOptions extends AuthRouteOptions {
  prisma: PrismaClient;
  providers?: ProviderAdapters;
  covers?: CoverOptions;
  storyFinder?: StoryFinderOptions;
  transferRateLimitMax?: number;
  connectRateLimitMax?: number;
  deviceRateLimitMax?: number;
}

export function createApp(opts: AppOptions) {
  const { prisma } = opts;
  const app = express();
  app.disable("x-powered-by");
  app.use(helmet());
  // Explicit origin (never wildcard) because cookie sessions use credentials.
  app.use(cors({ origin: config.WEB_ORIGIN, credentials: true }));
  // Library imports carry a whole file as text, so that one path allows a larger body.
  app.use("/api/library-transfer", express.json({ limit: "4mb" }));
  app.use(express.json({ limit: "100kb" }));
  app.use(cookieParser());

  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  app.use("/api", loadSession(prisma));
  app.use("/api/auth", authRouter(prisma, opts));
  app.use("/api/users", usersRouter(prisma));
  app.use("/api/library", libraryRouter(prisma));
  app.use("/api/extension", extensionRouter(prisma, {
      connectRateLimitMax: opts.connectRateLimitMax,
      deviceRateLimitMax: opts.deviceRateLimitMax,
    }));
  app.use("/api/library-transfer", libraryTransferRouter(prisma, opts.transferRateLimitMax));
  app.use("/api/insights", insightsRouter(prisma));
  app.use("/api/title-suggestions", suggestionsRouter(prisma));
  app.use("/api/admin/title-suggestions", adminSuggestionsRouter(prisma));
  app.use("/api", titlesRouter(prisma));
  app.use("/api/story-finder", storyFinderRouter(prisma, opts.storyFinder));
  app.use("/api/admin/story-finder", adminStoryFinderRouter(prisma, opts.storyFinder?.embedder));
  app.use("/api/covers", coversRouter(prisma, opts.covers));
  app.use("/api/admin/catalogue", adminCatalogueRouter(prisma));
  app.use("/api/admin/providers", adminProvidersRouter(prisma, opts.providers ?? {}));

  app.use((_req, res) => {
    res.status(404).json({ error: { code: "NOT_FOUND", message: "Route not found" } });
  });
  app.use(errorHandler);

  return app;
}
