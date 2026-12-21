import { LibraryStatus } from "@prisma/client";
import { parseChapterLabel } from "@akashic/shared";
import { z } from "zod";

// Personal-library import/export formats (Phase 3).
//
// Exports contain ONLY the signed-in user's own entries and no account data (no user id, email or
// session information). Imports never read a user id from a file: every entry is written for the
// signed-in user, so a file cannot be used to touch or reveal another user's library.

export const EXPORT_FORMAT = "akashic-records-library";
export const EXPORT_VERSION = 1;
export const MAX_ROWS = 2000;

export type ImportFormat = "akashic-json" | "akashic-csv" | "mal-xml";

export interface ExportEntry {
  titleId: string;
  mainTitle: string;
  mangadexId: string | null;
  myanimelistId: string | null;
  status: LibraryStatus;
  progress: string | null;
  startedAt: Date | null;
  completedAt: Date | null;
  isFavourite: boolean;
}

/** One entry as read from a file, before it is matched to the catalogue. */
export interface ParsedRow {
  index: number;
  title: string;
  titleId?: string;
  mangadexId?: string;
  myanimelistId?: string;
  status: LibraryStatus;
  progress: string | null;
  startedAt: Date | null;
  completedAt: Date | null;
  /** null when the source has no such information (for example MyAnimeList). */
  isFavourite: boolean | null;
  warnings: string[];
}

export interface RowError {
  index: number;
  title: string | null;
  message: string;
}

export interface ParseResult {
  rows: ParsedRow[];
  errors: RowError[];
  /** Source fields that exist but are not part of this app's model (never imported). */
  ignoredFields: string[];
}

export class FileError extends Error {
  constructor(
    readonly code: "INVALID_FILE" | "UNSUPPORTED_VERSION" | "TOO_MANY_ROWS",
    message: string,
  ) {
    super(message);
  }
}

// ---------- export ----------

const iso = (d: Date | null) => (d ? d.toISOString() : null);

export function exportJson(entries: ExportEntry[], now = new Date()): string {
  return JSON.stringify(
    {
      format: EXPORT_FORMAT,
      version: EXPORT_VERSION,
      exportedAt: now.toISOString(),
      entries: entries.map((e) => ({
        titleId: e.titleId,
        mainTitle: e.mainTitle,
        externalIds: {
          ...(e.mangadexId ? { mangadex: e.mangadexId } : {}),
          ...(e.myanimelistId ? { myanimelist: e.myanimelistId } : {}),
        },
        status: e.status,
        progress: e.progress,
        startedAt: iso(e.startedAt),
        completedAt: iso(e.completedAt),
        isFavourite: e.isFavourite,
      })),
    },
    null,
    2,
  );
}

export const CSV_HEADER = [
  "title_id",
  "title",
  "mangadex_id",
  "myanimelist_id",
  "status",
  "progress",
  "started_at",
  "completed_at",
  "favourite",
] as const;

/** Cells that a spreadsheet could read as a formula are prefixed with an apostrophe. */
function csvCell(value: string | null): string {
  let v = value ?? "";
  if (/^[=+\-@\t\r]/.test(v)) v = `'${v}`;
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export function exportCsv(entries: ExportEntry[]): string {
  const lines = [CSV_HEADER.join(",")];
  for (const e of entries) {
    lines.push(
      [
        e.titleId,
        e.mainTitle,
        e.mangadexId,
        e.myanimelistId,
        e.status,
        e.progress,
        iso(e.startedAt),
        iso(e.completedAt),
        e.isFavourite ? "true" : "false",
      ]
        .map(csvCell)
        .join(","),
    );
  }
  return lines.join("\r\n") + "\r\n";
}

// ---------- shared helpers ----------

const statusSchema = z.nativeEnum(LibraryStatus);

function progressOf(raw: string | null | undefined): { value: string | null; warning?: string } {
  const text = raw?.trim();
  if (!text) return { value: null };
  try {
    return { value: parseChapterLabel(text).label };
  } catch {
    return { value: null, warning: `Progress "${text.slice(0, 40)}" is not a valid chapter label` };
  }
}

function dateOf(raw: string | null | undefined): Date | null | "invalid" {
  const text = raw?.trim();
  if (!text) return null;
  const d = new Date(text);
  return Number.isNaN(d.getTime()) ? "invalid" : d;
}

function checkSize(n: number) {
  if (n > MAX_ROWS) {
    throw new FileError("TOO_MANY_ROWS", `A file may contain at most ${MAX_ROWS} entries`);
  }
}

// ---------- Akashic JSON ----------

const jsonEntry = z.object({
  titleId: z.string().max(64).optional(),
  mainTitle: z.string().trim().min(1).max(500),
  externalIds: z
    .object({
      mangadex: z.string().max(64).optional(),
      myanimelist: z.string().max(64).optional(),
    })
    .optional(),
  status: statusSchema,
  progress: z.string().max(100).nullable().optional(),
  startedAt: z.string().nullable().optional(),
  completedAt: z.string().nullable().optional(),
  isFavourite: z.boolean().optional(),
});

export function parseAkashicJson(content: string): ParseResult {
  let data: unknown;
  try {
    data = JSON.parse(content);
  } catch {
    throw new FileError("INVALID_FILE", "The file is not valid JSON");
  }
  if (typeof data !== "object" || data === null) {
    throw new FileError("INVALID_FILE", "This is not an Akashic Records library export");
  }
  const doc = data as Record<string, unknown>;
  if (doc.format !== EXPORT_FORMAT) {
    throw new FileError("INVALID_FILE", "This is not an Akashic Records library export");
  }
  if (doc.version !== EXPORT_VERSION) {
    throw new FileError(
      "UNSUPPORTED_VERSION",
      `Export version ${String(doc.version)} is not supported (expected ${EXPORT_VERSION})`,
    );
  }
  if (!Array.isArray(doc.entries)) {
    throw new FileError("INVALID_FILE", "The export has no entries list");
  }
  checkSize(doc.entries.length);

  const rows: ParsedRow[] = [];
  const errors: RowError[] = [];
  doc.entries.forEach((raw, index) => {
    const parsed = jsonEntry.safeParse(raw);
    if (!parsed.success) {
      const title =
        typeof (raw as { mainTitle?: unknown })?.mainTitle === "string"
          ? String((raw as { mainTitle: string }).mainTitle).slice(0, 200)
          : null;
      errors.push({
        index,
        title,
        message: parsed.error.issues[0]?.message ?? "Invalid entry",
      });
      return;
    }
    const e = parsed.data;
    const warnings: string[] = [];
    const p = progressOf(e.progress);
    if (p.warning) warnings.push(p.warning);
    const started = dateOf(e.startedAt);
    const completed = dateOf(e.completedAt);
    if (started === "invalid" || completed === "invalid") {
      errors.push({ index, title: e.mainTitle, message: "A date is not valid" });
      return;
    }
    rows.push({
      index,
      title: e.mainTitle,
      titleId: e.titleId,
      mangadexId: e.externalIds?.mangadex,
      myanimelistId: e.externalIds?.myanimelist,
      status: e.status,
      progress: p.value,
      startedAt: started,
      completedAt: completed,
      isFavourite: e.isFavourite ?? false,
      warnings,
    });
  });
  return { rows, errors, ignoredFields: [] };
}

// ---------- Akashic CSV ----------

/** Minimal RFC 4180 reader: quoted cells, doubled quotes, CRLF or LF. */
export function parseCsv(content: string): string[][] {
  const text = content.replace(/^\uFEFF/, "");
  const out: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      if (row.some((x) => x !== "")) out.push(row);
      row = [];
    } else cell += c;
  }
  if (quoted) throw new FileError("INVALID_FILE", "The CSV has an unclosed quote");
  row.push(cell);
  if (row.some((x) => x !== "")) out.push(row);
  return out;
}

const unescapeCell = (v: string) => (/^'[=+\-@\t\r]/.test(v) ? v.slice(1) : v);

export function parseAkashicCsv(content: string): ParseResult {
  const table = parseCsv(content);
  const header = table[0]?.map((h) => h.trim().toLowerCase());
  if (!header || !["title", "status"].every((h) => header.includes(h))) {
    throw new FileError("INVALID_FILE", "The CSV needs at least the columns: title, status");
  }
  const body = table.slice(1);
  checkSize(body.length);
  const col = (r: string[], name: string) => {
    const i = header.indexOf(name);
    return i >= 0 ? unescapeCell((r[i] ?? "").trim()) : "";
  };

  const rows: ParsedRow[] = [];
  const errors: RowError[] = [];
  body.forEach((r, index) => {
    const title = col(r, "title");
    const status = statusSchema.safeParse(col(r, "status").toUpperCase().replace(/[ -]/g, "_"));
    if (!title) return void errors.push({ index, title: null, message: "The title is empty" });
    if (!status.success) {
      return void errors.push({ index, title, message: `Unknown status "${col(r, "status")}"` });
    }
    const warnings: string[] = [];
    const p = progressOf(col(r, "progress"));
    if (p.warning) warnings.push(p.warning);
    const started = dateOf(col(r, "started_at"));
    const completed = dateOf(col(r, "completed_at"));
    if (started === "invalid" || completed === "invalid") {
      return void errors.push({ index, title, message: "A date is not valid" });
    }
    const fav = col(r, "favourite").toLowerCase();
    rows.push({
      index,
      title,
      titleId: col(r, "title_id") || undefined,
      mangadexId: col(r, "mangadex_id") || undefined,
      myanimelistId: col(r, "myanimelist_id") || undefined,
      status: status.data,
      progress: p.value,
      startedAt: started,
      completedAt: completed,
      isFavourite: fav === "" ? null : ["true", "1", "yes"].includes(fav),
      warnings,
    });
  });
  return { rows, errors, ignoredFields: [] };
}

// ---------- MyAnimeList XML export ----------
//
// MyAnimeList's "Export My List" produces <myanimelist><manga>...</manga></myanimelist> with the
// user's own list. Only the fields below are read; scores, comments, tags, re-read counts and
// similar data are listed as ignored. The parser is a small tag reader: it never resolves DOCTYPE,
// external entities or processing instructions (so XML entity attacks do not apply).

const MAL_IGNORED = [
  "my_score",
  "my_comments",
  "my_tags",
  "my_times_read",
  "my_reread_value",
  "my_read_volumes",
  "my_scanalation_group",
  "my_storage",
  "my_retail_volumes",
];

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function xmlText(raw: string): string {
  const cdata = raw.match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/);
  if (cdata) return cdata[1]!.trim();
  return raw
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
      if (e.startsWith("#x")) return String.fromCodePoint(parseInt(e.slice(2), 16) || 63);
      if (e.startsWith("#")) return String.fromCodePoint(parseInt(e.slice(1), 10) || 63);
      return ENTITIES[e.toLowerCase()] ?? m;
    })
    .trim();
}

function xmlField(block: string, tag: string): string {
  const m = block.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "i"));
  return m ? xmlText(m[1]!) : "";
}

const MAL_STATUS: Record<string, LibraryStatus> = {
  reading: "READING",
  completed: "COMPLETED",
  "on-hold": "ON_HOLD",
  onhold: "ON_HOLD",
  dropped: "DROPPED",
  "plan to read": "PLAN_TO_READ",
  "1": "READING",
  "2": "COMPLETED",
  "3": "ON_HOLD",
  "4": "DROPPED",
  "6": "PLAN_TO_READ",
};

function malDate(raw: string): Date | null {
  // MyAnimeList writes unknown dates as 0000-00-00 (or with 00 parts).
  if (!raw || /^0000|-00/.test(raw)) return null;
  const d = new Date(`${raw}T00:00:00.000Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function parseMalXml(content: string): ParseResult {
  if (!/<myanimelist[\s>]/i.test(content)) {
    throw new FileError("INVALID_FILE", "This does not look like a MyAnimeList export");
  }
  const blocks = [...content.matchAll(/<manga>([\s\S]*?)<\/manga>/gi)].map((m) => m[1]!);
  if (blocks.length === 0 && /<anime>/i.test(content)) {
    throw new FileError(
      "INVALID_FILE",
      "This is a MyAnimeList anime export. Export your manga list instead.",
    );
  }
  checkSize(blocks.length);

  const rows: ParsedRow[] = [];
  const errors: RowError[] = [];
  blocks.forEach((b, index) => {
    const title = xmlField(b, "manga_title");
    if (!title) return void errors.push({ index, title: null, message: "The title is empty" });
    const statusText = xmlField(b, "my_status").toLowerCase();
    const status = MAL_STATUS[statusText];
    if (!status) {
      return void errors.push({ index, title, message: `Unknown status "${statusText}"` });
    }
    const warnings: string[] = [];
    const read = Number.parseInt(xmlField(b, "my_read_chapters"), 10);
    const p = Number.isFinite(read) && read > 0 ? progressOf(String(read)) : { value: null };
    if ("warning" in p && p.warning) warnings.push(p.warning);
    rows.push({
      index,
      title,
      myanimelistId: xmlField(b, "manga_mangadb_id") || undefined,
      status,
      progress: p.value,
      startedAt: malDate(xmlField(b, "my_start_date")),
      completedAt: malDate(xmlField(b, "my_finish_date")),
      isFavourite: null,
      warnings,
    });
  });
  const ignoredFields = MAL_IGNORED.filter((tag) =>
    blocks.some((b) => {
      const v = xmlField(b, tag);
      return v !== "" && v !== "0";
    }),
  );
  return { rows, errors, ignoredFields };
}

export function parseImport(format: ImportFormat, content: string): ParseResult {
  switch (format) {
    case "akashic-json":
      return parseAkashicJson(content);
    case "akashic-csv":
      return parseAkashicCsv(content);
    case "mal-xml":
      return parseMalXml(content);
  }
}
