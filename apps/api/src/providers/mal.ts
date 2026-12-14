import type { FormatType, PublicationStatus } from "@prisma/client";
import { z } from "zod";
import { ProviderHttpClient } from "./http.js";
import { splitTags } from "./taxonomy.js";
import type { ProviderAdapter, ProviderTitle } from "./types.js";

const BASE = "https://api.myanimelist.net/v2";
const FIELDS =
  "id,title,alternative_titles,start_date,end_date,synopsis,mean,num_scoring_users,media_type,status,genres,num_chapters,authors{first_name,last_name}";

// Lenient: MAL publishes no response samples (see docs/data-sources.md).
const mangaSchema = z.object({
  id: z.number().int(),
  title: z.string(),
  alternative_titles: z
    .object({
      synonyms: z.array(z.string()).default([]),
      en: z.string().nullish(),
      ja: z.string().nullish(),
    })
    .nullish(),
  start_date: z.string().nullish(),
  end_date: z.string().nullish(),
  synopsis: z.string().nullish(),
  mean: z.number().nullish(),
  num_scoring_users: z.number().nullish(),
  media_type: z.string().nullish(),
  status: z.string().nullish(),
  genres: z.array(z.object({ name: z.string() })).default([]),
  num_chapters: z.number().nullish(),
  authors: z
    .array(
      z.object({
        node: z.object({ first_name: z.string().nullish(), last_name: z.string().nullish() }),
        role: z.string().nullish(),
      }),
    )
    .default([]),
});
type MalManga = z.infer<typeof mangaSchema>;

const listSchema = z.object({ data: z.array(z.object({ node: mangaSchema })) });

const STATUS: Record<string, PublicationStatus> = {
  currently_publishing: "ONGOING",
  finished: "COMPLETED",
  on_hiatus: "HIATUS",
  discontinued: "CANCELLED",
};
const FORMAT: Record<string, FormatType> = {
  manga: "MANGA",
  manhwa: "MANHWA",
  manhua: "MANHUA",
};

/** Only full YYYY-MM-DD dates are used; partial dates are not guessed into full ones. */
function fullDate(value: string | null | undefined): Date | undefined {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const d = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

export function normalizeMal(raw: MalManga, retrievedAt: Date): ProviderTitle {
  const alt = raw.alternative_titles;
  const altTitles: ProviderTitle["altTitles"] = [];
  for (const s of alt?.synonyms ?? []) altTitles.push({ name: s });
  if (alt?.en) altTitles.push({ name: alt.en, language: "en" });
  if (alt?.ja) altTitles.push({ name: alt.ja, language: "ja" });

  const { genres, themes } = splitTags(raw.genres.map((g) => g.name));
  const creators: ProviderTitle["creators"] = [];
  for (const a of raw.authors) {
    const name = [a.node.first_name, a.node.last_name].filter(Boolean).join(" ").trim();
    if (!name) continue;
    const role = (a.role ?? "").toLowerCase();
    creators.push({
      name,
      role:
        role.includes("art") && !role.includes("story")
          ? "ARTIST"
          : role.includes("story")
            ? "AUTHOR"
            : "OTHER",
    });
  }

  return {
    provider: "MYANIMELIST",
    externalId: String(raw.id),
    externalUrl: `https://myanimelist.net/manga/${raw.id}`,
    mainTitle: raw.title,
    altTitles,
    synopsis: raw.synopsis?.trim() ? raw.synopsis : undefined,
    formatType: FORMAT[raw.media_type ?? ""] ?? (raw.media_type ? "OTHER" : "UNKNOWN"),
    publicationStatus: STATUS[raw.status ?? ""] ?? "UNKNOWN",
    publicationStartDate: fullDate(raw.start_date),
    publicationEndDate: fullDate(raw.end_date),
    genres,
    themes,
    creators,
    score:
      typeof raw.mean === "number"
        ? { value: raw.mean, count: raw.num_scoring_users ?? undefined }
        : undefined,
    // MAL reports 0 when unknown; that is "no data", not zero chapters.
    reportedChapterCount: raw.num_chapters && raw.num_chapters > 0 ? raw.num_chapters : undefined,
    reportedStatus: raw.status ?? undefined,
    retrievedAt,
  };
}

export class MalAdapter implements ProviderAdapter {
  readonly provider = "MYANIMELIST" as const;
  constructor(private http: ProviderHttpClient) {}

  async searchTitles(query: string, opts: { limit?: number } = {}): Promise<ProviderTitle[]> {
    const p = new URLSearchParams({
      q: query,
      limit: String(Math.min(opts.limit ?? 10, 20)),
      fields: FIELDS,
    });
    const body = listSchema.parse(await this.http.getJson(`${BASE}/manga?${p}`));
    const now = new Date();
    return body.data.map((d) => normalizeMal(d.node, now));
  }

  async getTitle(externalId: string): Promise<ProviderTitle> {
    const id = z.coerce.number().int().positive().parse(externalId);
    const raw = mangaSchema.parse(
      await this.http.getJson(`${BASE}/manga/${id}?fields=${encodeURIComponent(FIELDS)}`),
    );
    return normalizeMal(raw, new Date());
  }
}
