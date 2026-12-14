import type { FormatType, PublicationStatus } from "@prisma/client";
import { z } from "zod";
import { ProviderHttpClient } from "./http.js";
import { splitTags } from "./taxonomy.js";
import type { ProviderAdapter, ProviderTitle } from "./types.js";

const BASE = "https://api.mangadex.org";
const UUID = z.string().uuid();

// Lenient on purpose: live shapes could not be verified from this network (see docs/data-sources.md).
const langMap = z.record(z.string());
const looseLangMap = z.union([
  langMap,
  z.array(z.unknown()).transform(() => ({}) as Record<string, string>),
]);

const mangaSchema = z.object({
  id: z.string(),
  attributes: z.object({
    title: looseLangMap.default({}),
    altTitles: z.array(langMap).default([]),
    description: looseLangMap.default({}),
    originalLanguage: z.string().nullish(),
    status: z.string().nullish(),
    tags: z
      .array(
        z.object({
          attributes: z.object({ name: looseLangMap, group: z.string().nullish() }),
        }),
      )
      .default([]),
  }),
  relationships: z
    .array(
      z.object({ id: z.string(), type: z.string(), attributes: z.record(z.unknown()).nullish() }),
    )
    .default([]),
});
type MdManga = z.infer<typeof mangaSchema>;

const singleSchema = z.object({ data: mangaSchema });
const listSchema = z.object({ data: z.array(mangaSchema) });
const statsSchema = z.object({
  statistics: z.record(
    z.object({
      rating: z.object({ average: z.number().nullish(), bayesian: z.number().nullish() }).nullish(),
    }),
  ),
});

const STATUS: Record<string, PublicationStatus> = {
  ongoing: "ONGOING",
  completed: "COMPLETED",
  hiatus: "HIATUS",
  cancelled: "CANCELLED",
};

function formatFor(lang: string | null | undefined, tagNames: string[]): FormatType {
  const l = (lang ?? "").toLowerCase();
  // Origin language is a hint, not proof (plan §1.3); web-comic tags refine Korean titles.
  if (l === "ko") {
    return tagNames.some((t) => ["web comic", "long strip"].includes(t.toLowerCase()))
      ? "WEBTOON"
      : "MANHWA";
  }
  if (l === "ja") return "MANGA";
  if (l.startsWith("zh")) return "MANHUA";
  return "UNKNOWN";
}

const first = (m: Record<string, string>) => m.en ?? Object.values(m)[0];

export function normalizeMangaDex(
  raw: MdManga,
  rating: number | undefined,
  retrievedAt: Date,
): ProviderTitle {
  const a = raw.attributes;
  const mainTitle = first(a.title) ?? "Untitled";
  const tags = a.tags.filter((t) => ["genre", "theme"].includes(t.attributes.group ?? ""));
  const tagNames = a.tags.map((t) => first(t.attributes.name) ?? "");
  const { genres, themes } = splitTags(
    tags.map((t) => first(t.attributes.name) ?? "").filter(Boolean),
  );

  const alt: { name: string; language?: string }[] = [];
  for (const entry of a.altTitles) {
    for (const [language, name] of Object.entries(entry)) alt.push({ name, language });
  }
  // Other-language main titles are also aliases.
  for (const [language, name] of Object.entries(a.title)) {
    if (name !== mainTitle) alt.push({ name, language });
  }

  const creators: ProviderTitle["creators"] = [];
  let cover: string | undefined;
  for (const rel of raw.relationships) {
    const attrs = rel.attributes ?? {};
    if ((rel.type === "author" || rel.type === "artist") && typeof attrs.name === "string") {
      creators.push({ name: attrs.name, role: rel.type === "author" ? "AUTHOR" : "ARTIST" });
    }
    if (rel.type === "cover_art" && typeof attrs.fileName === "string") {
      cover = `mangadex:${raw.id}/${attrs.fileName}`;
    }
  }

  const description = first(a.description);
  return {
    provider: "MANGADEX",
    externalId: raw.id,
    externalUrl: `https://mangadex.org/title/${raw.id}`,
    mainTitle,
    originalTitle: undefined,
    altTitles: alt,
    synopsis: description?.trim() ? description : undefined,
    originLanguage: a.originalLanguage ?? undefined,
    formatType: formatFor(a.originalLanguage, tagNames),
    publicationStatus: STATUS[a.status ?? ""] ?? "UNKNOWN",
    genres,
    themes,
    creators,
    coverReference: cover,
    score: rating === undefined ? undefined : { value: rating },
    retrievedAt,
  };
}

const INCLUDES = ["cover_art", "author", "artist"];

export class MangaDexAdapter implements ProviderAdapter {
  readonly provider = "MANGADEX" as const;
  constructor(private http: ProviderHttpClient) {}

  async searchTitles(query: string, opts: { limit?: number } = {}): Promise<ProviderTitle[]> {
    const p = new URLSearchParams();
    p.set("title", query);
    p.set("limit", String(Math.min(opts.limit ?? 10, 20)));
    p.append("originalLanguage[]", "ko");
    for (const r of ["safe", "suggestive"]) p.append("contentRating[]", r);
    for (const i of INCLUDES) p.append("includes[]", i);
    const body = listSchema.parse(await this.http.getJson(`${BASE}/manga?${p}`));
    const now = new Date();
    return body.data.map((m) => normalizeMangaDex(m, undefined, now));
  }

  async getTitle(externalId: string): Promise<ProviderTitle> {
    const id = UUID.parse(externalId);
    const p = new URLSearchParams();
    for (const i of INCLUDES) p.append("includes[]", i);
    const manga = singleSchema.parse(await this.http.getJson(`${BASE}/manga/${id}?${p}`)).data;

    // Statistics are optional: a failure here must not block the import.
    let rating: number | undefined;
    try {
      const stats = statsSchema.parse(await this.http.getJson(`${BASE}/statistics/manga/${id}`));
      rating = stats.statistics[id]?.rating?.average ?? undefined;
    } catch {
      rating = undefined;
    }
    return normalizeMangaDex(manga, rating, new Date());
  }
}
