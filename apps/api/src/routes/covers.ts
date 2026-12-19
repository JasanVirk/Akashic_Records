import type { PrismaClient } from "@prisma/client";
import { Router, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { config } from "../config.js";

// Cover proxy (docs/data-sources.md, "Cover-source policy").
// - Clients never supply a URL: only a title id and a size. The upstream URL is built from the
//   stored MangaDex id + a validated filename, and must be https://uploads.mangadex.org/covers/...
// - Bytes are streamed through to the response; nothing is written to disk or cached here.
// - Any failure yields a locally generated placeholder, never an upstream error body.

export const COVER_HOST = "uploads.mangadex.org";
export const COVER_SIZES = [256, 512] as const;
export type CoverSize = (typeof COVER_SIZES)[number];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}\.(?:jpe?g|png|gif|webp)$/i;
const REF = /^mangadex:([^/]+)\/([^/]+)$/;

export class CoverRefError extends Error {}

/** Parses a stored `mangadex:{id}/{fileName}` reference. Throws on anything unexpected. */
export function parseCoverRef(ref: string): { mangaId: string; fileName: string } {
  const m = REF.exec(ref);
  if (!m || !UUID.test(m[1]!) || !FILE_NAME.test(m[2]!) || m[2]!.includes("..")) {
    throw new CoverRefError("Invalid cover reference");
  }
  return { mangaId: m[1]!.toLowerCase(), fileName: m[2]! };
}

/** Builds the upstream URL and re-checks host and path, so a bug above can never make an open proxy. */
export function buildCoverUrl(mangaId: string, fileName: string, size: CoverSize): URL {
  if (!UUID.test(mangaId) || !FILE_NAME.test(fileName) || fileName.includes("..")) {
    throw new CoverRefError("Invalid cover reference");
  }
  const url = new URL(`https://${COVER_HOST}/covers/${mangaId}/${fileName}.${size}.jpg`);
  if (
    url.protocol !== "https:" ||
    url.hostname !== COVER_HOST ||
    !url.pathname.startsWith("/covers/")
  ) {
    throw new CoverRefError("Disallowed cover URL");
  }
  return url;
}

/** Runs at most `max` tasks at once; the rest wait their turn. Slots are handed over directly. */
class Limiter {
  private active = 0;
  private waiting: Array<() => void> = [];
  constructor(private max: number) {}
  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.active >= this.max) await new Promise<void>((resolve) => this.waiting.push(resolve));
    else this.active++;
    try {
      return await task();
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.active--;
    }
  }
}

export interface CoverOptions {
  /** Most upstream image fetches in flight at once (default 6), so a page of covers cannot flood MangaDex. */
  maxConcurrent?: number;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxBytes?: number;
  rateLimitMax?: number;
}

const querySchema = z.object({
  size: z
    .enum(["256", "512"])
    .default("256")
    .transform((s) => Number(s) as CoverSize),
});

function placeholder(res: Response, reason: string) {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="362" viewBox="0 0 256 362" role="img" aria-label="Cover unavailable">` +
    `<rect width="256" height="362" fill="#2b2f3a"/>` +
    `<rect x="16" y="16" width="224" height="330" fill="none" stroke="#4a5063" stroke-width="2" stroke-dasharray="8 6"/>` +
    `<text x="128" y="186" fill="#9aa1b5" font-family="sans-serif" font-size="18" text-anchor="middle">No cover</text></svg>`;
  res
    .status(200)
    .set({
      "Content-Type": "image/svg+xml",
      "X-Cover-Fallback": reason,
      "Cache-Control": "no-store",
    })
    .send(svg);
}

/** Reads at most maxBytes; returns null when the body is larger. */
async function readBounded(body: ReadableStream<Uint8Array>, maxBytes: number) {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

export function coversRouter(prisma: PrismaClient, opts: CoverOptions = {}) {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 20_000;
  const maxBytes = opts.maxBytes ?? 2 * 1024 * 1024;
  const limiter = new Limiter(opts.maxConcurrent ?? 6);
  const router = Router();

  router.use(
    rateLimit({
      windowMs: 60_000,
      limit: opts.rateLimitMax ?? 300,
      standardHeaders: true,
      legacyHeaders: false,
    }),
  );

  router.get("/:titleId", async (req, res, next) => {
    try {
      const idOk = z.string().uuid().safeParse(req.params.titleId);
      const q = querySchema.safeParse(req.query);
      if (!idOk.success || !q.success) {
        res
          .status(400)
          .json({ error: { code: "VALIDATION_ERROR", message: "Invalid cover request" } });
        return;
      }
      const title = await prisma.title.findUnique({
        where: { id: idOk.data },
        select: {
          coverReference: true,
          mappings: { where: { provider: "MANGADEX" }, select: { externalId: true } },
        },
      });
      if (!title?.coverReference) return placeholder(res, "no-cover");

      let url: URL;
      try {
        const { mangaId, fileName } = parseCoverRef(title.coverReference);
        // The reference must belong to the title's own stored MangaDex mapping.
        if (title.mappings[0]?.externalId.toLowerCase() !== mangaId)
          return placeholder(res, "invalid-ref");
        url = buildCoverUrl(mangaId, fileName, q.data.size);
      } catch {
        return placeholder(res, "invalid-ref");
      }

      // The timeout starts when a slot is acquired, not while queued behind other covers.
      await limiter.run(async () => {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), timeoutMs);
        try {
          const upstream = await fetchImpl(url, {
            signal: ctrl.signal,
            redirect: "manual",
            headers: { "User-Agent": config.PROVIDER_USER_AGENT, Accept: "image/*" },
          });
          if (upstream.status === 404) return placeholder(res, "missing");
          const type = upstream.headers.get("content-type") ?? "";
          if (!upstream.ok || !upstream.body || !/^image\/(jpeg|png|gif|webp)\b/i.test(type)) {
            return placeholder(res, "upstream-error");
          }
          const declared = Number(upstream.headers.get("content-length") ?? 0);
          if (declared > maxBytes) {
            await upstream.body.cancel();
            return placeholder(res, "too-large");
          }
          const bytes = await readBounded(upstream.body, maxBytes);
          if (!bytes) return placeholder(res, "too-large");
          res
            .status(200)
            .set({
              "Content-Type": type.split(";")[0]!.trim(),
              "Content-Length": String(bytes.length),
              "X-Content-Type-Options": "nosniff",
              "Cross-Origin-Resource-Policy": "same-site",
              // No server-side cache; browser caching stays off until provider rules are verified.
              "Cache-Control": "no-store",
            })
            .end(bytes);
        } catch {
          // Network failure or timeout.
          placeholder(res, ctrl.signal.aborted ? "timeout" : "upstream-error");
        } finally {
          clearTimeout(timer);
        }
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
