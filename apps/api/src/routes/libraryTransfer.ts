import type { LibraryStatus, PrismaClient } from "@prisma/client";
import { parseChapterLabel } from "@akashic/shared";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { requireAuth, requireCsrf } from "../auth/middleware.js";
import { HttpError } from "../errors.js";
import {
  exportCsv,
  exportJson,
  FileError,
  parseImport,
  type ExportEntry,
  type ParsedRow,
} from "../transfer/format.js";
import { matchRows, type Match } from "../transfer/match.js";

// Personal library import/export. The user id ALWAYS comes from the session. Imports are a
// two-step flow: /preview changes nothing and /commit re-reads the same file on the server (the
// client never sends a plan to trust), applying only the user's explicit per-row choices.

const MAX_CONTENT = 3_000_000;

const importSchema = z
  .object({
    format: z.enum(["akashic-json", "akashic-csv", "mal-xml"]),
    content: z.string().min(1).max(MAX_CONTENT),
    // row index -> what to do when the title is already in the library (default: keep mine)
    decisions: z.record(z.string(), z.enum(["keep", "replace"])).default({}),
  })
  .strict();

type RowAction = "create" | "conflict" | "unmatched" | "ambiguous" | "duplicate";

interface PlannedRow {
  index: number;
  title: string;
  action: RowAction;
  match: Match;
  incoming: Pick<ParsedRow, "status" | "progress" | "isFavourite" | "startedAt" | "completedAt">;
  existing: { status: LibraryStatus; progress: string | null; isFavourite: boolean } | null;
  progressBackwards: boolean;
  warnings: string[];
  row: ParsedRow;
}

const toEntry = (e: {
  titleId: string;
  status: LibraryStatus;
  lastReadChapterLabel: string | null;
  startedAt: Date | null;
  completedAt: Date | null;
  isFavourite: boolean;
  title: { mainTitle: string; mappings: { provider: string; externalId: string }[] };
}): ExportEntry => ({
  titleId: e.titleId,
  mainTitle: e.title.mainTitle,
  mangadexId: e.title.mappings.find((m) => m.provider === "MANGADEX")?.externalId ?? null,
  myanimelistId: e.title.mappings.find((m) => m.provider === "MYANIMELIST")?.externalId ?? null,
  status: e.status,
  progress: e.lastReadChapterLabel,
  startedAt: e.startedAt,
  completedAt: e.completedAt,
  isFavourite: e.isFavourite,
});

async function plan(prisma: PrismaClient, userId: string, rows: ParsedRow[]) {
  const matches = await matchRows(prisma, rows);
  const matchedIds = [
    ...new Set(
      [...matches.values()].flatMap((m) => (m.kind === "matched" ? [m.titleId] : [])),
    ),
  ];
  const existing = await prisma.userLibraryEntry.findMany({
    where: { userId, titleId: { in: matchedIds } },
  });
  const existingBy = new Map(existing.map((e) => [e.titleId, e]));
  const seen = new Set<string>();

  return rows.map((row): PlannedRow => {
    const match = matches.get(row.index) ?? { kind: "unmatched" as const };
    const base = {
      index: row.index,
      title: row.title,
      match,
      incoming: {
        status: row.status,
        progress: row.progress,
        isFavourite: row.isFavourite,
        startedAt: row.startedAt,
        completedAt: row.completedAt,
      },
      existing: null as PlannedRow["existing"],
      progressBackwards: false,
      warnings: row.warnings,
      row,
    };
    if (match.kind === "unmatched") return { ...base, action: "unmatched" };
    if (match.kind === "ambiguous") return { ...base, action: "ambiguous" };
    if (seen.has(match.titleId)) return { ...base, action: "duplicate" };
    seen.add(match.titleId);
    const current = existingBy.get(match.titleId);
    if (!current) return { ...base, action: "create" };
    const incomingSort = row.progress === null ? null : parseChapterLabel(row.progress).sortValue;
    const currentSort = current.lastReadChapterSortValue?.toNumber() ?? null;
    return {
      ...base,
      action: "conflict",
      existing: {
        status: current.status,
        progress: current.lastReadChapterLabel,
        isFavourite: current.isFavourite,
      },
      progressBackwards:
        incomingSort !== null &&
        Number.isFinite(incomingSort) &&
        currentSort !== null &&
        incomingSort < currentSort,
    };
  });
}

function summarize(planned: PlannedRow[]) {
  const count = (a: RowAction) => planned.filter((p) => p.action === a).length;
  return {
    create: count("create"),
    conflict: count("conflict"),
    unmatched: count("unmatched"),
    ambiguous: count("ambiguous"),
    duplicate: count("duplicate"),
  };
}

export function libraryTransferRouter(prisma: PrismaClient, rateLimitMax = 20) {
  const router = Router();
  router.use(
    rateLimit({
      windowMs: 60_000,
      limit: rateLimitMax,
      standardHeaders: true,
      legacyHeaders: false,
      message: { error: { code: "RATE_LIMITED", message: "Too many requests. Please wait." } },
    }),
  );
  router.use(requireAuth);

  router.get("/export", async (req, res, next) => {
    try {
      const format = z.enum(["json", "csv"]).parse(req.query.format ?? "json");
      const rows = await prisma.userLibraryEntry.findMany({
        where: { userId: req.auth!.user.id },
        orderBy: [{ title: { mainTitle: "asc" } }, { id: "asc" }],
        include: {
          title: {
            select: { mainTitle: true, mappings: { select: { provider: true, externalId: true } } },
          },
        },
      });
      const entries = rows.map(toEntry);
      const stamp = new Date().toISOString().slice(0, 10);
      res.setHeader("Cache-Control", "no-store");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="akashic-library-${stamp}.${format}"`,
      );
      if (format === "csv") {
        res.type("text/csv; charset=utf-8").send(exportCsv(entries));
      } else {
        res.type("application/json; charset=utf-8").send(exportJson(entries));
      }
    } catch (err) {
      next(err);
    }
  });

  async function prepare(req: import("express").Request) {
    const body = importSchema.parse(req.body);
    try {
      const parsed = parseImport(body.format, body.content);
      const planned = await plan(prisma, req.auth!.user.id, parsed.rows);
      return { body, parsed, planned };
    } catch (e) {
      if (e instanceof FileError) throw new HttpError(400, e.code, e.message);
      throw e;
    }
  }

  router.post("/preview", requireCsrf, async (req, res, next) => {
    try {
      const { parsed, planned } = await prepare(req);
      res.json({
        summary: { ...summarize(planned), errors: parsed.errors.length, total: parsed.rows.length + parsed.errors.length },
        ignoredFields: parsed.ignoredFields,
        errors: parsed.errors,
        rows: planned.map((p) => ({
          index: p.index,
          title: p.title,
          action: p.action,
          match: p.match,
          incoming: p.incoming,
          existing: p.existing,
          progressBackwards: p.progressBackwards,
          warnings: p.warnings,
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  router.post("/commit", requireCsrf, async (req, res, next) => {
    try {
      const { body, parsed, planned } = await prepare(req);
      const userId = req.auth!.user.id;
      const now = new Date();
      let created = 0;
      let replaced = 0;
      let kept = 0;
      const failed: { index: number; title: string; message: string }[] = [];

      for (const p of planned) {
        if (p.match.kind !== "matched") continue;
        const titleId = p.match.titleId;
        const r = p.row;
        try {
          if (p.action === "create") {
            await prisma.userLibraryEntry.create({
              data: {
                userId,
                titleId,
                status: r.status,
                isFavourite: r.isFavourite ?? false,
                startedAt: r.startedAt ?? (r.status === "READING" || r.status === "COMPLETED" ? now : null),
                completedAt: r.status === "COMPLETED" ? (r.completedAt ?? now) : null,
                ...progressFields(r.progress, now),
              },
            });
            created++;
          } else if (p.action === "conflict") {
            if (body.decisions[String(p.index)] !== "replace") {
              kept++;
              continue;
            }
            const current = await prisma.userLibraryEntry.findUnique({
              where: { userId_titleId: { userId, titleId } },
            });
            await prisma.userLibraryEntry.update({
              where: { userId_titleId: { userId, titleId } },
              data: {
                status: r.status,
                ...(r.isFavourite !== null ? { isFavourite: r.isFavourite } : {}),
                startedAt:
                  r.startedAt ??
                  current?.startedAt ??
                  (r.status === "READING" || r.status === "COMPLETED" ? now : null),
                completedAt: r.status === "COMPLETED" ? (r.completedAt ?? now) : null,
                ...progressFields(r.progress, now),
              },
            });
            replaced++;
          }
        } catch (e) {
          console.error("Library import row failed:", e instanceof Error ? e.message : "unknown");
          failed.push({ index: p.index, title: p.title, message: "Could not be saved" });
        }
      }
      const counts = summarize(planned);
      res.json({
        created,
        replaced,
        kept,
        skipped: {
          unmatched: counts.unmatched,
          ambiguous: counts.ambiguous,
          duplicate: counts.duplicate,
          invalid: parsed.errors.length,
        },
        failed,
        errors: parsed.errors,
        unmatched: planned
          .filter((p) => p.action === "unmatched" || p.action === "ambiguous")
          .map((p) => ({ index: p.index, title: p.title, reason: p.action })),
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

function progressFields(progress: string | null, now: Date) {
  if (progress === null) return {};
  const parsed = parseChapterLabel(progress);
  return {
    lastReadChapterLabel: parsed.label,
    lastReadChapterSortValue: parsed.sortValue,
    lastProgressUpdatedAt: now,
  };
}
