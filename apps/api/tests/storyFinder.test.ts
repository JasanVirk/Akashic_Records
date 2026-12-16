import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HashingEmbedder, type Embedder } from "../src/storyFinder/embedder.js";
import { embedPending, refreshRepresentations } from "../src/storyFinder/indexer.js";
import { makeApp, prisma } from "./helpers.js";

// These tests use a deterministic word-hashing embedder, so they prove the retrieval LOGIC
// (fusion, filters, explanations, confidence, fallbacks) - not real-world semantic quality.
// The thresholds below are calibrated for that fake embedder only.
const thresholds = { semanticStrong: 0.35, semanticPossible: 0.2 };
const embedder = new HashingEmbedder();
const app = makeApp({ storyFinder: { embedder, thresholds } });
const ids: Record<string, string> = {};

const search = (body: object, a = app) => request(a).post("/api/story-finder/search").send(body);
const titles = (res: request.Response) =>
  res.body.results.map((r: { mainTitle: string }) => r.mainTitle);
const find = (res: request.Response, name: string) =>
  res.body.results.find((r: { mainTitle: string }) => r.mainTitle === name);

async function clean() {
  await prisma.title.deleteMany();
  await prisma.genre.deleteMany();
  await prisma.storyTheme.deleteMany();
}

beforeAll(async () => {
  await clean();
  const genre: Record<string, string> = {};
  for (const n of [
    "Action",
    "Fantasy",
    "Romance",
    "Slice Of Life",
    "Comedy",
    "Horror",
    "Supernatural",
  ]) {
    genre[n] = (await prisma.genre.create({ data: { name: n } })).id;
  }
  const theme: Record<string, string> = {};
  for (const n of [
    "Tower Climbing",
    "Revenge",
    "Regression",
    "Dungeon",
    "Academy",
    "Martial Arts",
  ]) {
    theme[n] = (await prisma.storyTheme.create({ data: { name: n } })).id;
  }
  const dark = await prisma.subgenre.create({
    data: { genreId: genre["Fantasy"]!, name: "Dark Fantasy" },
  });

  const mk = async (
    name: string,
    o: {
      synopsis?: string;
      genres?: string[];
      themes?: string[];
      sub?: boolean;
      format?: "MANHWA" | "WEBTOON";
    },
  ) => {
    ids[name] = (
      await prisma.title.create({
        data: {
          mainTitle: name,
          synopsis: o.synopsis ?? null,
          formatType: o.format ?? "MANHWA",
          genres: { create: (o.genres ?? []).map((n) => ({ genreId: genre[n]! })) },
          storyThemes: { create: (o.themes ?? []).map((n) => ({ storyThemeId: theme[n]! })) },
          ...(o.sub ? { subgenres: { create: [{ subgenreId: dark.id }] } } : {}),
        },
      })
    ).id;
  };
  await mk("Tower of Ash", {
    synopsis: "A porter climbs a deadly tower to take revenge on the guild that killed his sister.",
    genres: ["Fantasy", "Action"],
    themes: ["Tower Climbing", "Revenge"],
    sub: true,
  });
  await mk("Second Life Knight", {
    synopsis:
      "A knight is sent back in time after his death and uses his memories of the future to save the kingdom.",
    genres: ["Fantasy"],
    themes: ["Regression"],
    format: "WEBTOON",
  });
  await mk("Cafe Moonlight", {
    synopsis: "Two coworkers slowly fall in love while running a small cafe.",
    genres: ["Slice Of Life", "Romance"],
  });
  await mk("Dungeon Janitor", {
    synopsis: "A janitor cleans a dungeon and accidentally becomes the strongest hunter.",
    genres: ["Fantasy", "Comedy"],
    themes: ["Dungeon"],
  });
  await mk("Ghost Academy", {
    synopsis: "Students at a remote academy investigate ghosts haunting their dormitory.",
    genres: ["Horror", "Supernatural"],
    themes: ["Academy"],
  });
  await mk("Blank Slate", { genres: ["Action"], themes: ["Martial Arts"] }); // no synopsis
  await mk("Nameless", {}); // no tags, no synopsis: not searchable
  await refreshRepresentations(prisma);
  await embedPending(prisma, embedder);
});
afterAll(async () => {
  await clean();
  await prisma.$disconnect();
});

describe("free-text search and ranking", () => {
  it("ranks the matching story first and explains it from stored data", async () => {
    const res = await search({ description: "he climbs a tower to get revenge for his sister" });
    expect(res.status).toBe(200);
    expect(res.body.mode).toBe("HYBRID");
    expect(titles(res)[0]).toBe("Tower of Ash");
    const top = res.body.results[0];
    expect(top.confidence).toBe("STRONG");
    expect(top.explanation.join(" | ")).toMatch(
      /Its tags include elements you described: .*Revenge/,
    );
    expect(top.explanation.join(" | ")).toMatch(/Its story text mentions: .*tower/);
    expect(top.similarity).toBeGreaterThan(0.2);
    expect(res.body.notice).toBeNull();
  });

  it("finds a different story from a different memory", async () => {
    const res = await search({
      description: "the knight went back in time and remembers the future",
    });
    expect(titles(res)[0]).toBe("Second Life Knight");
  });

  it("copes with a vague, imprecise memory", async () => {
    const res = await search({ description: "something about a guild and a very tall tower" });
    expect(titles(res)).toContain("Tower of Ash");
    expect(titles(res)[0]).toBe("Tower of Ash");
    expect(find(res, "Tower of Ash").confidence).not.toBe("WEAK");
  });

  it("matches on a single remembered word", async () => {
    const res = await search({ description: "janitor" });
    expect(titles(res)[0]).toBe("Dungeon Janitor");
  });

  it("returns an honest weak/no-match answer instead of inventing a title", async () => {
    const res = await search({ description: "alien spaceship invasion with giant robots" });
    expect(res.status).toBe(200);
    expect(res.body.results.every((r: { confidence: string }) => r.confidence !== "STRONG")).toBe(
      true,
    );
    expect(res.body.notice).toMatch(/No strong match found/);
  });

  it("never returns titles that have no story data, and reports coverage", async () => {
    const res = await search({ description: "nameless" });
    expect(titles(res)).not.toContain("Nameless");
    expect(res.body.coverage).toEqual({ searchable: 6, total: 7 });
  });

  it("returns at most `limit` results", async () => {
    const res = await search({ description: "a tower dungeon academy knight cafe", limit: 2 });
    expect(res.body.results.length).toBeLessThanOrEqual(2);
  });
});

describe("missing synopsis", () => {
  it("is found by its tags but flagged as limited data and never marked strong", async () => {
    const res = await search({ description: "martial arts action fighter" });
    const blank = find(res, "Blank Slate");
    expect(blank).toBeDefined();
    expect(blank.limitedData).toBe(true);
    expect(blank.confidence).not.toBe("STRONG");
    expect(blank.explanation).toContain(
      "No synopsis on record, so this match is based on tags only",
    );
  });
});

describe("structured filters", () => {
  it("restricts results to the selected genre and format", async () => {
    const res = await search({ description: "love and small cafe", genres: ["Romance"] });
    expect(titles(res)).toEqual(["Cafe Moonlight"]);
    expect(find(res, "Cafe Moonlight").explanation).toContain(
      "Matches your selected genres: Romance",
    );
    const webtoon = await search({ description: "knight tower dungeon", format: "WEBTOON" });
    expect(titles(webtoon)).toEqual(["Second Life Knight"]);
  });

  it("filters by theme and subgenre (any value within a category)", async () => {
    const byTheme = await search({
      description: "dungeon academy",
      themes: ["Academy", "Dungeon"],
    });
    expect(titles(byTheme).sort()).toEqual(["Dungeon Janitor", "Ghost Academy"]);
    const bySub = await search({ description: "tower", subgenres: ["Dark Fantasy"] });
    expect(titles(bySub)).toEqual(["Tower of Ash"]);
  });

  it("works with filters alone, ordered by how many selections match", async () => {
    const res = await search({ genres: ["Fantasy", "Action"] });
    expect(res.body.mode).toBe("FILTERS_ONLY");
    expect(titles(res)[0]).toBe("Tower of Ash"); // matches both selected genres
    expect(titles(res)).toEqual(
      expect.arrayContaining(["Second Life Knight", "Dungeon Janitor", "Blank Slate"]),
    );
    expect(res.body.notice).toMatch(/Add a description/);
    expect(res.body.results.every((r: { confidence: string }) => r.confidence === "POSSIBLE")).toBe(
      true,
    );
  });

  it("says so when no title matches the filters", async () => {
    const res = await search({ description: "tower", genres: ["Romance"], themes: ["Revenge"] });
    expect(res.body.results).toEqual([]);
    expect(res.body.notice).toMatch(/No titles match the selected filters/);
  });
});

describe("validation", () => {
  it("rejects an empty query, whitespace and stop-word-only descriptions", async () => {
    for (const body of [
      {},
      { description: "" },
      { description: "    " },
      { description: "the and of it" },
    ]) {
      const res = await search(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body.error.code).toBe("EMPTY_QUERY");
    }
  });

  it("rejects malformed input", async () => {
    for (const body of [
      { description: "x".repeat(1001) },
      { description: "tower", limit: 21 },
      { description: "tower", limit: 0 },
      { description: "tower", format: "NOPE" },
      { description: "tower", genres: "Fantasy" },
      { description: "tower", extra: true },
      { description: "tower", genres: new Array(11).fill("a") },
    ]) {
      expect((await search(body)).status, JSON.stringify(body).slice(0, 60)).toBe(400);
    }
  });

  it("treats odd characters as plain text (no query injection)", async () => {
    const res = await search({ description: "tower'); DROP TABLE titles;-- & | ! ( ) :*" });
    expect(res.status).toBe(200);
    expect(await prisma.title.count()).toBe(7);
  });

  it("never exposes embeddings or the stored representation", async () => {
    const res = await search({ description: "tower revenge" });
    const text = JSON.stringify(res.body);
    expect(text).not.toMatch(/embedding|storyRepresentation|story_representation/);
  });
});

describe("fallbacks", () => {
  it("falls back to keywords and filters when no embedder is configured", async () => {
    const res = await search({ description: "a porter climbs a tower" }, makeApp());
    expect(res.status).toBe(200);
    expect(res.body.mode).toBe("KEYWORD_ONLY");
    expect(titles(res)[0]).toBe("Tower of Ash");
    expect(res.body.notice).toMatch(/not available/);
    expect(res.body.results[0].similarity).toBeNull();
    expect(res.body.results[0].confidence).not.toBe("STRONG");
  });

  it("falls back, with a notice, when the embedder fails at query time", async () => {
    const broken: Embedder = {
      model: embedder.model,
      embed: async () => {
        throw new Error("model offline");
      },
    };
    const res = await search(
      { description: "a porter climbs a tower" },
      makeApp({ storyFinder: { embedder: broken } }),
    );
    expect(res.status).toBe(200);
    expect(res.body.mode).toBe("KEYWORD_ONLY");
    expect(res.body.notice).toMatch(/Semantic search failed/);
    expect(titles(res)[0]).toBe("Tower of Ash");
  });

  it("ignores embeddings produced by a different model", async () => {
    const other: Embedder = { model: "some-other-model", embed: (t) => embedder.embed(t) };
    const res = await search(
      { description: "a porter climbs a tower" },
      makeApp({ storyFinder: { embedder: other, thresholds } }),
    );
    expect(
      res.body.results.every((r: { similarity: number | null }) => r.similarity === null),
    ).toBe(true);
  });
});

describe("rate limiting and filters endpoint", () => {
  it("limits how often the expensive search can be called", async () => {
    const limited = makeApp({ storyFinder: { embedder, thresholds, rateLimitMax: 2 } });
    expect((await search({ description: "tower" }, limited)).status).toBe(200);
    expect((await search({ description: "tower" }, limited)).status).toBe(200);
    const third = await search({ description: "tower" }, limited);
    expect(third.status).toBe(429);
    expect(third.body.error.code).toBe("RATE_LIMITED");
  });

  it("lists the curated taxonomy for the page", async () => {
    const res = await request(app).get("/api/story-finder/filters");
    expect(res.body.genres).toContain("Fantasy");
    expect(res.body.themes).toEqual(
      expect.arrayContaining(["Revenge", "Regression", "Tower Climbing"]),
    );
    expect(res.body.subgenres).toEqual([{ name: "Dark Fantasy", genre: "Fantasy" }]);
    expect(res.body.formats).not.toContain("UNKNOWN");
  });
});

describe("strong matches need real corroboration", () => {
  // A stand-in embedder that makes every query look identical to Tower of Ash (similarity 1.0), so
  // only the corroboration rule decides between STRONG and POSSIBLE.
  const lookalike = async () => {
    const rep = (await prisma.title.findUniqueOrThrow({ where: { id: ids["Tower of Ash"]! } }))
      .storyRepresentation!;
    const e: Embedder = { model: embedder.model, embed: async (t) => t.map(() => []) };
    const [vec] = await embedder.embed([rep]);
    e.embed = async (t) => t.map(() => vec!);
    return makeApp({ storyFinder: { embedder: e, thresholds } });
  };

  it("does not call a match strong on a single coincidental shared word", async () => {
    const res = await search({ description: "porter" }, await lookalike());
    const top = find(res, "Tower of Ash");
    expect(top.similarity).toBe(1);
    expect(top.confidence).toBe("POSSIBLE");
  });

  it("does call it strong with two shared words and high similarity", async () => {
    const res = await search({ description: "porter guild" }, await lookalike());
    expect(find(res, "Tower of Ash").confidence).toBe("STRONG");
  });
});
