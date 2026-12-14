import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeApp, prisma } from "./helpers.js";

const app = makeApp();
const ids: Record<string, string> = {};

async function clean() {
  await prisma.title.deleteMany();
  await prisma.genre.deleteMany();
  await prisma.storyTheme.deleteMany();
  await prisma.creator.deleteMany();
}

beforeAll(async () => {
  await clean();
  const action = await prisma.genre.create({ data: { name: "Action" } });
  const fantasy = await prisma.genre.create({ data: { name: "Fantasy" } });
  const sub = await prisma.subgenre.create({ data: { genreId: fantasy.id, name: "Dark Fantasy" } });
  const theme = await prisma.storyTheme.create({ data: { name: "Revenge" } });

  const tower = await prisma.title.create({
    data: {
      mainTitle: "Tower of Echoes",
      originalTitle: "에코의 탑",
      synopsis: "Climb.",
      coverReference: "mangadex:22222222-2222-4222-8222-222222222222/c.jpg",
      formatType: "MANHWA",
      publicationStatus: "ONGOING",
      alternativeTitles: { create: [{ name: "Echo Spire", language: "en" }] },
      genres: { create: [{ genreId: action.id }, { genreId: fantasy.id }] },
      subgenres: { create: [{ subgenreId: sub.id }] },
      storyThemes: { create: [{ storyThemeId: theme.id }] },
      creators: { create: [{ role: "AUTHOR", creator: { create: { name: "Kim Ra" } } }] },
      mappings: {
        create: [
          { provider: "MANGADEX", externalId: "22222222-2222-4222-8222-222222222222" },
          { provider: "MYANIMELIST", externalId: "99" },
        ],
      },
      providerData: {
        create: [
          { provider: "MANGADEX", score: 8.1, retrievedAt: new Date() },
          { provider: "MYANIMELIST", score: 7.4, scoreCount: 1200, retrievedAt: new Date() },
        ],
      },
      availability: {
        create: [
          {
            provider: "MANGADEX",
            language: "en",
            indexedChapterCount: 40,
            latestIndexedChapterLabel: "40.5",
            retrievedAt: new Date(),
          },
        ],
      },
    },
  });
  const blade = await prisma.title.create({
    data: {
      mainTitle: "Blade Garden",
      formatType: "WEBTOON",
      publicationStatus: "COMPLETED",
      genres: { create: [{ genreId: action.id }] },
    },
  });
  const quiet = await prisma.title.create({
    data: { mainTitle: "Quiet Harbor", formatType: "MANHWA", publicationStatus: "HIATUS" },
  });
  Object.assign(ids, { tower: tower.id, blade: blade.id, quiet: quiet.id });
});
afterAll(async () => {
  await clean();
  await prisma.$disconnect();
});

const titles = async (qs = "") => (await request(app).get(`/api/titles${qs}`)).body;
const names = (b: { results: { mainTitle: string }[] }) => b.results.map((r) => r.mainTitle);

describe("GET /api/titles", () => {
  it("is public and lists titles sorted by title", async () => {
    const res = await request(app).get("/api/titles");
    expect(res.status).toBe(200);
    expect(names(res.body)).toEqual(["Blade Garden", "Quiet Harbor", "Tower of Echoes"]);
    expect(res.body.total).toBe(3);
  });

  it("searches main title, original title and alternative titles, case-insensitively", async () => {
    expect(names(await titles("?q=tower"))).toEqual(["Tower of Echoes"]);
    expect(names(await titles("?q=echo%20spire"))).toEqual(["Tower of Echoes"]);
    expect(names(await titles("?q=에코"))).toEqual(["Tower of Echoes"]);
    expect(names(await titles("?q=nothing-matches"))).toEqual([]);
  });

  it("treats search text literally, not as a pattern", async () => {
    expect(names(await titles("?q=%25"))).toEqual([]);
  });

  it("filters by genre (all selected genres must match), subgenre, theme, format and status", async () => {
    expect(names(await titles("?genre=Action"))).toEqual(["Blade Garden", "Tower of Echoes"]);
    expect(names(await titles("?genre=Action&genre=Fantasy"))).toEqual(["Tower of Echoes"]);
    expect(names(await titles("?subgenre=Dark%20Fantasy"))).toEqual(["Tower of Echoes"]);
    expect(names(await titles("?theme=Revenge"))).toEqual(["Tower of Echoes"]);
    expect(names(await titles("?format=WEBTOON"))).toEqual(["Blade Garden"]);
    expect(names(await titles("?status=HIATUS"))).toEqual(["Quiet Harbor"]);
    expect(names(await titles("?genre=Action&format=MANHWA"))).toEqual(["Tower of Echoes"]);
  });

  it("sorts and paginates deterministically", async () => {
    const p1 = await titles("?pageSize=2&page=1");
    const p2 = await titles("?pageSize=2&page=2");
    expect(names(p1)).toEqual(["Blade Garden", "Quiet Harbor"]);
    expect(names(p2)).toEqual(["Tower of Echoes"]);
    expect(p1.totalPages).toBe(2);
    const recent = await titles("?sort=recent");
    expect(names(recent)[0]).toBe("Quiet Harbor");
  });

  it("rejects invalid parameters", async () => {
    for (const qs of ["?sort=score", "?page=0", "?pageSize=500", "?format=NOPE", "?status=x"]) {
      expect((await request(app).get(`/api/titles${qs}`)).status).toBe(400);
    }
  });

  it("returns the proxied cover URL, never the provider URL", async () => {
    const body = await titles("?q=tower");
    expect(body.results[0].coverUrl).toBe(`/api/covers/${ids.tower}?size=256`);
    expect(JSON.stringify(body)).not.toContain("mangadex");
    const none = await titles("?q=quiet");
    expect(none.results[0].coverUrl).toBeNull();
  });
});

describe("GET /api/titles/:id", () => {
  it("returns full detail with labelled per-provider scores and availability", async () => {
    const res = await request(app).get(`/api/titles/${ids.tower}`);
    expect(res.status).toBe(200);
    const b = res.body;
    expect(b.mainTitle).toBe("Tower of Echoes");
    expect(b.alternativeTitles).toEqual([{ name: "Echo Spire", language: "en" }]);
    expect(b.genres).toEqual(["Action", "Fantasy"]);
    expect(b.subgenres).toEqual([{ name: "Dark Fantasy", genre: "Fantasy" }]);
    expect(b.themes).toEqual(["Revenge"]);
    expect(b.creators).toEqual([{ name: "Kim Ra", role: "AUTHOR" }]);
    expect(b.coverUrl).toBe(`/api/covers/${ids.tower}?size=512`);
    expect(b.coverSource).toBe("MangaDex");

    const scores = Object.fromEntries(
      b.providerScores.map((p: { provider: string }) => [p.provider, p]),
    );
    expect(scores.MANGADEX).toMatchObject({ source: "MangaDex", score: 8.1, scoreCount: null });
    expect(scores.MYANIMELIST).toMatchObject({
      source: "MyAnimeList",
      score: 7.4,
      scoreCount: 1200,
    });
    expect(b).not.toHaveProperty("averageScore");
    expect(b.chapterAvailability).toMatchObject([
      {
        source: "MangaDex",
        language: "en",
        indexedChapterCount: 40,
        latestIndexedChapterLabel: "40.5",
      },
    ]);
    expect(b.sources.map((s: { source: string }) => s.source).sort()).toEqual([
      "MangaDex",
      "MyAnimeList",
    ]);
  });

  it("does not leak internal provider references", async () => {
    const res = await request(app).get(`/api/titles/${ids.tower}`);
    expect(JSON.stringify(res.body)).not.toContain("mangadex:");
  });

  it("returns 404 for unknown and malformed ids", async () => {
    expect((await request(app).get("/api/titles/not-a-uuid")).status).toBe(404);
    expect(
      (await request(app).get("/api/titles/44444444-4444-4444-8444-444444444444")).status,
    ).toBe(404);
  });

  it("handles a sparse title without provider data", async () => {
    const res = await request(app).get(`/api/titles/${ids.quiet}`);
    expect(res.status).toBe(200);
    expect(res.body.providerScores).toEqual([]);
    expect(res.body.coverUrl).toBeNull();
    expect(res.body.coverSource).toBeNull();
  });
});

describe("GET /api/genres", () => {
  it("lists genres alphabetically", async () => {
    const res = await request(app).get("/api/genres");
    expect(res.body.genres).toEqual(["Action", "Fantasy"]);
  });
});
