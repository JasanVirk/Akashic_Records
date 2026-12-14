import type { PrismaClient, Provider } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { requireAdmin, requireAuth, requireCsrf } from "../auth/middleware.js";
import { IngestError, importProviderTitle } from "../catalogue/ingest.js";
import { HttpError } from "../errors.js";
import { ProviderHttpError } from "../providers/http.js";
import type { ProviderAdapter } from "../providers/types.js";

export type ProviderAdapters = Partial<Record<Provider, ProviderAdapter>>;

const PROVIDERS: Record<string, Provider> = { mangadex: "MANGADEX", myanimelist: "MYANIMELIST" };

function adapterFor(adapters: ProviderAdapters, slug: string | undefined): ProviderAdapter {
  const provider = PROVIDERS[slug ?? ""];
  if (!provider) throw new HttpError(404, "UNKNOWN_PROVIDER", "Unknown provider");
  const adapter = adapters[provider];
  if (!adapter) throw new HttpError(503, "PROVIDER_UNAVAILABLE", `${provider} is not configured`);
  return adapter;
}

const importSchema = z
  .object({
    externalId: z.string().min(1).max(64),
    linkToTitleId: z.string().uuid().optional(),
    createNew: z.boolean().optional(),
  })
  .strict();

const searchSchema = z.object({ q: z.string().trim().min(1).max(100) });

/** Provider failures become 502 so a provider outage never looks like a bug in our API. */
function mapError(err: unknown): unknown {
  if (err instanceof ProviderHttpError)
    return new HttpError(502, "PROVIDER_ERROR", "Provider request failed");
  if (err instanceof IngestError) {
    const status = err.code === "TITLE_NOT_FOUND" || err.code === "MAPPING_NOT_FOUND" ? 404 : 409;
    return new HttpError(status, err.code, err.message);
  }
  return err;
}

// Admin-triggered, targeted imports only (no bulk mirroring).
export function adminProvidersRouter(prisma: PrismaClient, adapters: ProviderAdapters) {
  const router = Router();
  router.use(requireAuth, requireAdmin);

  router.get("/:provider/search", async (req, res, next) => {
    try {
      const { q } = searchSchema.parse(req.query);
      const results = await adapterFor(adapters, req.params.provider).searchTitles(q, {
        limit: 10,
      });
      res.json({ results });
    } catch (err) {
      next(mapError(err));
    }
  });

  router.post("/:provider/import", requireCsrf, async (req, res, next) => {
    try {
      const body = importSchema.parse(req.body);
      const adapter = adapterFor(adapters, req.params.provider);
      const providerTitle = await adapter.getTitle(body.externalId);
      const result = await importProviderTitle(prisma, providerTitle, body);
      res
        .status(result.status === "CREATED" ? 201 : result.status === "AMBIGUOUS" ? 409 : 200)
        .json(result);
    } catch (err) {
      next(mapError(err));
    }
  });

  return router;
}
