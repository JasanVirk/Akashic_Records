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
    contentRating: z.string().nullish(),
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

const tagListSchema = z.object({
  data: z.array(z.object({ id: z.string(), attributes: z.object({ name: looseLangMap }) })),
});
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
  // Many Korean titles have no English main title, only a romanized one; their English name is
  // then an alias. Prefer English when it exists anywhere, and keep the other name as an alias.
  const englishAlias = a.altTitles.map((e) => e.en).find((n): n is string => !!n);
  const mainTitle = a.title.en ?? englishAlias ?? first(a.title) ?? "Untitled";
  const tags = a.tags.filter((t) => ["genre", "theme"].includes(t.attributes.group ?? ""));
  const tagNames = a.tags.map((t) => first(t.attributes.name) ?? "");
  const { genres, themes } = splitTags(
    tags.map((t) => first(t.attributes.name) ?? "").filter(Boolean),
  );

  const alt: { name: string; language?: string }[] = [];
  for (const entry of a.altTitles) {
    for (const [language, name] of Object.entries(entry)) {
      if (name !== mainTitle) alt.push({ name, language });
    }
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

/** Catalogue policy (owner decision): never import titles carrying these tags. */
export const EXCLUDED_TAG_NAMES = ["Sexual Violence", "Gore", "Incest"];

const INCLUDES = ["cover_art", "author", "artist"];

export interface TopRatedOptions {
  limit: number;
  /** English tag names; a title carrying ANY of them is left out. */
  excludedTagNames: string[];
}

export class MangaDexAdapter implements ProviderAdapter {
  readonly provider = "MANGADEX" as const;
  constructor(private http: ProviderHttpClient) {}

  async searchTitles(query: string, opts: { limit?: number } = {}): Promise<ProviderTitle[]> {
    const p = new URLSearchParams();
    p.set("title", query);
    p.set("limit", String(Math.min(opts.limit ?? 10, 20)));
    p.append("originalLanguage[]", "ko");
    p.append("contentRating[]", "safe"); // catalogue policy: safe rating only
    for (const i of INCLUDES) p.append("includes[]", i);
    const body = listSchema.parse(await this.http.getJson(`${BASE}/manga?${p}`));
    const now = new Date();
    const banned = new Set(EXCLUDED_TAG_NAMES.map((n) => n.toLowerCase()));
    return body.data
      .filter(
        (m) =>
          m.attributes.contentRating === "safe" &&
          !m.attributes.tags.some((t) =>
            banned.has((first(t.attributes.name) ?? "").toLowerCase()),
          ),
      )
      .map((m) => normalizeMangaDex(m, undefined, now));
  }

  /**
   * Korean-origin titles ordered by MangaDex's rating (its Bayesian average, so titles with a handful
   * of votes cannot top the list), restricted to the "safe" content rating and without the excluded
   * tags. The filters are sent to MangaDex AND re-checked here on every returned record.
   * Used by the one-off curated import script, not by a public route.
   */
  async listTopRatedKorean(opts: TopRatedOptions): Promise<ProviderTitle[]> {
    const wanted = new Set(opts.excludedTagNames.map((n) => n.toLowerCase()));
    const tagBody = tagListSchema.parse(await this.http.getJson(`${BASE}/manga/tag`));
    const excludedIds = tagBody.data
      .filter((t) => wanted.has((first(t.attributes.name) ?? "").toLowerCase()))
      .map((t) => t.id);
    if (excludedIds.length !== wanted.size) {
      // Refuse rather than silently import without the full exclusion list.
      throw new Error("Could not resolve every excluded tag name to a MangaDex tag id");
    }

    const accepted: MdManga[] = [];
    for (let offset = 0; accepted.length < opts.limit && offset < 500; offset += 100) {
      const p = new URLSearchParams();
      p.set("limit", "100");
      p.set("offset", String(offset));
      p.append("originalLanguage[]", "ko");
      p.append("contentRating[]", "safe");
      for (const id of excludedIds) p.append("excludedTags[]", id);
      p.set("excludedTagsMode", "OR");
      p.set("order[rating]", "desc");
      for (const i of INCLUDES) p.append("includes[]", i);
      const page = listSchema.parse(await this.http.getJson(`${BASE}/manga?${p}`));
      if (page.data.length === 0) break;
      for (const m of page.data) {
        const names = m.attributes.tags.map((t) => (first(t.attributes.name) ?? "").toLowerCase());
        const ok =
          m.attributes.originalLanguage === "ko" &&
          m.attributes.contentRating === "safe" &&
          !names.some((n) => wanted.has(n));
        if (ok && accepted.length < opts.limit) accepted.push(m);
      }
      if (page.data.length < 100) break;
    }

    // Ratings in one batched request; a failure only means no score, never a failed import.
    const ratings = new Map<string, number>();
    try {
      for (let i = 0; i < accepted.length; i += 100) {
        const q = new URLSearchParams();
        for (const m of accepted.slice(i, i + 100)) q.append("manga[]", m.id);
        const stats = statsSchema.parse(await this.http.getJson(`${BASE}/statistics/manga?${q}`));
        for (const [id, v] of Object.entries(stats.statistics)) {
          if (v.rating?.average != null) ratings.set(id, v.rating.average);
        }
      }
    } catch {
      /* scores are optional */
    }
    const now = new Date();
    return accepted.map((m) => normalizeMangaDex(m, ratings.get(m.id), now));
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
