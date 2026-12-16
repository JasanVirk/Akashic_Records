import { Prisma, type FormatType, type PrismaClient, type PublicationStatus } from "@prisma/client";
import { toVectorLiteral, type Embedder } from "./embedder.js";
import { matchingWords, stem, stems, tokenize, toOrTsQuery } from "./text.js";

// Hybrid Story Finder retrieval (plan §6.3): semantic similarity (pgvector) + keyword full-text
// (PostgreSQL) fused with reciprocal rank fusion, restricted by optional structured filters and
// nudged by how many selected facets a title matches. Everything shown as an explanation is
// computed from stored data; nothing is generated.

export type Confidence = "STRONG" | "POSSIBLE" | "WEAK";

export interface Thresholds {
  /** Cosine similarity at or above which a semantic match counts as strong (with corroboration). */
  semanticStrong: number;
  /** Cosine similarity at or above which a semantic match counts as a possibility. */
  semanticPossible: number;
}

// Starting values for all-MiniLM-L6-v2. They MUST be calibrated on the reviewed evaluation set
// (docs/story-finder.md) once real titles exist; they are not claims of measured accuracy.
export const DEFAULT_THRESHOLDS: Thresholds = { semanticStrong: 0.5, semanticPossible: 0.3 };

const POOL = 50; // candidates taken from each retrieval method
const RRF_K = 60;
const FACET_BOOST = 0.005;
const MAX_FACET_CANDIDATES = 5000;

export interface SearchInput {
  description?: string;
  genres: string[];
  subgenres: string[];
  themes: string[];
  format?: FormatType;
  status?: PublicationStatus;
  limit: number;
}

export interface SearchDeps {
  prisma: PrismaClient;
  /** Absent (or failing) means keyword + filters only. */
  embedder?: Embedder;
  thresholds?: Thresholds;
}

export interface StoryResult {
  id: string;
  mainTitle: string;
  formatType: FormatType;
  publicationStatus: PublicationStatus;
  coverUrl: string | null;
  genres: string[];
  confidence: Confidence;
  /** Cosine similarity of the title's embedding to the description, when semantic search ran. */
  similarity: number | null;
  /** True when the title has no synopsis, so it is represented by its tags only. */
  limitedData: boolean;
  /** Each line is derived from stored metadata or measured similarity. */
  explanation: string[];
}

export interface SearchResponse {
  mode: "HYBRID" | "KEYWORD_ONLY" | "FILTERS_ONLY";
  results: StoryResult[];
  coverage: { searchable: number; total: number };
  notice: string | null;
}

const joinNames = (xs: string[]) => xs.join(", ");

function facetWhere(input: SearchInput): Prisma.TitleWhereInput[] {
  const and: Prisma.TitleWhereInput[] = [];
  if (input.genres.length)
    and.push({ genres: { some: { genre: { name: { in: input.genres } } } } });
  if (input.subgenres.length)
    and.push({ subgenres: { some: { subgenre: { name: { in: input.subgenres } } } } });
  if (input.themes.length)
    and.push({ storyThemes: { some: { storyTheme: { name: { in: input.themes } } } } });
  if (input.format) and.push({ formatType: input.format });
  if (input.status) and.push({ publicationStatus: input.status });
  return and;
}

const rrf = (rank: number) => 1 / (RRF_K + rank);

export async function searchStories(deps: SearchDeps, input: SearchInput): Promise<SearchResponse> {
  const { prisma } = deps;
  const th = deps.thresholds ?? DEFAULT_THRESHOLDS;
  const description =
    input.description && tokenize(input.description).length > 0 ? input.description : undefined;
  const and = facetWhere(input);
  const hasFacets = and.length > 0;

  const [total, searchable] = await Promise.all([
    prisma.title.count(),
    prisma.title.count({ where: { storyRepresentation: { not: null } } }),
  ]);
  const coverage = { searchable, total };

  // Hard structured filters: ANY value within a category, ALL categories together.
  let restrictIds: string[] | null = null;
  if (hasFacets) {
    const rows = await prisma.title.findMany({
      where: { AND: and },
      select: { id: true },
      take: MAX_FACET_CANDIDATES,
    });
    restrictIds = rows.map((r) => r.id);
    if (restrictIds.length === 0) {
      return {
        mode: description ? "KEYWORD_ONLY" : "FILTERS_ONLY",
        results: [],
        coverage,
        notice: "No titles match the selected filters. Try removing one.",
      };
    }
  }
  const idFilter = restrictIds ? Prisma.sql`AND id = ANY(${restrictIds}::text[])` : Prisma.empty;

  const sim = new Map<string, number>();
  const semRank = new Map<string, number>();
  const kwRank = new Map<string, number>();
  let mode: SearchResponse["mode"] = description ? "KEYWORD_ONLY" : "FILTERS_ONLY";
  let semanticFailed = false;

  if (description) {
    if (deps.embedder) {
      try {
        const [vec] = await deps.embedder.embed([description]);
        const lit = toVectorLiteral(vec!);
        const rows = await prisma.$queryRaw<{ id: string; sim: number }[]>`
          SELECT id, (1 - (embedding <=> ${lit}::vector))::float8 AS sim
          FROM titles
          WHERE embedding IS NOT NULL AND embedding_model = ${deps.embedder.model} ${idFilter}
          ORDER BY embedding <=> ${lit}::vector
          LIMIT ${POOL}`;
        rows.forEach((r, i) => {
          sim.set(r.id, r.sim);
          semRank.set(r.id, i + 1);
        });
        mode = "HYBRID";
      } catch (err) {
        semanticFailed = true;
        console.error(
          "Story Finder embedding failed:",
          err instanceof Error ? err.message : "unknown",
        );
      }
    }
    const tsq = toOrTsQuery(description);
    if (tsq) {
      const rows = await prisma.$queryRaw<{ id: string }[]>`
        SELECT id
        FROM titles, to_tsquery('english', ${tsq}) q
        WHERE to_tsvector('english', coalesce(story_representation, '')) @@ q ${idFilter}
        ORDER BY ts_rank_cd(to_tsvector('english', coalesce(story_representation, '')), q) DESC, id
        LIMIT ${POOL}`;
      rows.forEach((r, i) => kwRank.set(r.id, i + 1));
    }
  }

  // Candidate ids: retrieved ones when there is a description; otherwise the filtered set.
  let ids: string[] = description
    ? [...new Set([...semRank.keys(), ...kwRank.keys()])]
    : (restrictIds ?? []);
  if (!description) ids = ids.slice(0, 200);
  if (ids.length === 0) {
    return {
      mode,
      results: [],
      coverage,
      notice: description
        ? "No matching titles found. Try different or fewer words, or remove some filters."
        : "No titles match the selected filters.",
    };
  }

  const rows = await prisma.title.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      mainTitle: true,
      formatType: true,
      publicationStatus: true,
      coverReference: true,
      storyRepresentation: true,
      genres: { select: { genre: { select: { name: true } } } },
      subgenres: { select: { subgenre: { select: { name: true } } } },
      storyThemes: { select: { storyTheme: { select: { name: true } } } },
    },
  });

  const descStems = description ? stems(description) : new Set<string>();
  const scored = rows.map((t) => {
    const genres = t.genres.map((g) => g.genre.name).sort();
    const subgenres = t.subgenres.map((s) => s.subgenre.name).sort();
    const themes = t.storyThemes.map((s) => s.storyTheme.name).sort();
    const matchedGenres = genres.filter((g) => input.genres.includes(g));
    const matchedSubs = subgenres.filter((g) => input.subgenres.includes(g));
    const matchedThemes = themes.filter((g) => input.themes.includes(g));
    const facetCount = matchedGenres.length + matchedSubs.length + matchedThemes.length;

    // The story line of the stored representation (it never contains a line break).
    const story =
      t.storyRepresentation
        ?.split("\n")
        .find((l) => l.startsWith("Story: "))
        ?.slice(7) ?? "";
    const hasStoryText = story.length > 0;

    // Tags of the title that the user's own description mentions (stem-aware, all words present).
    const mentioned = description
      ? [...genres, ...subgenres, ...themes].filter((tag) => {
          const ts = tokenize(tag).map(stem);
          return ts.length > 0 && ts.every((s) => descStems.has(s));
        })
      : [];
    const storyWords = description && story ? matchingWords(description, story) : [];

    const s = sim.get(t.id) ?? null;
    const score =
      (semRank.has(t.id) ? rrf(semRank.get(t.id)!) : 0) +
      (kwRank.has(t.id) ? rrf(kwRank.get(t.id)!) : 0) +
      FACET_BOOST * facetCount;

    const explanation: string[] = [];
    if (matchedGenres.length)
      explanation.push(`Matches your selected genres: ${joinNames(matchedGenres)}`);
    if (matchedSubs.length)
      explanation.push(`Matches your selected subgenres: ${joinNames(matchedSubs)}`);
    if (matchedThemes.length)
      explanation.push(`Matches your selected themes: ${joinNames(matchedThemes)}`);
    const extra = mentioned.filter(
      (m) => ![...matchedGenres, ...matchedSubs, ...matchedThemes].includes(m),
    );
    if (extra.length)
      explanation.push(`Its tags include elements you described: ${joinNames(extra)}`);
    if (storyWords.length) explanation.push(`Its story text mentions: ${joinNames(storyWords)}`);
    if (s !== null && s >= th.semanticPossible) {
      explanation.push(
        `Overall similarity to your description: ${s.toFixed(2)} (1.00 is identical)`,
      );
    }
    if (!hasStoryText)
      explanation.push("No synopsis on record, so this match is based on tags only");

    const lexical = mentioned.length > 0 || storyWords.length > 0 || kwRank.has(t.id);
    // STRONG needs real corroboration: a described tag, a selected facet, or at least TWO of the
    // user's words in the story text. One shared word (e.g. "becomes") is too easy a coincidence.
    const corroborated = mentioned.length > 0 || facetCount > 0 || storyWords.length >= 2;
    let confidence: Confidence;
    if (!description) confidence = "POSSIBLE";
    else if (s !== null && s >= th.semanticStrong && corroborated && hasStoryText)
      confidence = "STRONG";
    else if ((s !== null && s >= th.semanticPossible) || lexical) confidence = "POSSIBLE";
    else confidence = "WEAK";
    if (explanation.length === 0)
      explanation.push("Weak overall similarity; shown only as a possibility");

    return {
      score,
      result: {
        id: t.id,
        mainTitle: t.mainTitle,
        formatType: t.formatType,
        publicationStatus: t.publicationStatus,
        coverUrl: t.coverReference ? `/api/covers/${t.id}?size=256` : null,
        genres,
        confidence,
        similarity: s === null ? null : Math.round(s * 100) / 100,
        limitedData: !hasStoryText,
        explanation,
      } satisfies StoryResult,
      facetCount,
    };
  });

  scored.sort(
    (a, b) =>
      b.score - a.score ||
      b.facetCount - a.facetCount ||
      a.result.mainTitle.localeCompare(b.result.mainTitle) ||
      a.result.id.localeCompare(b.result.id),
  );
  // Facet-only mode: score is just the facet boost, so order is by matched facets then title.
  const results = scored.slice(0, input.limit).map((x) => x.result);

  let notice: string | null = null;
  if (!description) {
    notice = "Showing titles that match your selections. Add a description to rank them by story.";
  } else if (mode === "KEYWORD_ONLY") {
    notice = semanticFailed
      ? "Semantic search failed, so these results use keywords and filters only."
      : "Semantic search is not available right now, so these results use keywords and filters only.";
  }
  if (description && !results.some((r) => r.confidence === "STRONG")) {
    const none = "No strong match found. These are possibilities, not confirmed answers.";
    notice = notice ? `${notice} ${none}` : none;
  }
  return { mode, results, coverage, notice };
}
