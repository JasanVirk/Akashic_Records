import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { makeApp, prisma, registerUser, resetDb } from "./helpers.js";

const app = makeApp();
type U = Awaited<ReturnType<typeof registerUser>>;
let alice: U;
let bob: U;
const ids: Record<string, string> = {};

const get = (u: U, p: string) => request(app).get(p).set("Cookie", u.cookie);
const names = (b: { results: { mainTitle: string }[] }) => b.results.map((r) => r.mainTitle);

async function clean() {
  await resetDb();
  await prisma.title.deleteMany();
  await prisma.genre.deleteMany();
}

beforeAll(async () => {
  await clean();
  const g: Record<string, string> = {};
  for (const n of ["Action", "Fantasy", "Romance", "Horror"]) {
    g[n] = (await prisma.genre.create({ data: { name: n } })).id;
  }
  const mk = async (name: string, genres: string[], format: "MANHWA" | "WEBTOON" = "MANHWA") =>
    (ids[name] = (
      await prisma.title.create({
        data: {
          mainTitle: name,
          formatType: format,
          genres: { create: genres.map((n) => ({ genreId: g[n]! })) },
        },
      })
    ).id);
  await mk("Fav", ["Action", "Fantasy"]);
  await mk("Dropped", ["Horror"], "WEBTOON");
  await mk("Match", ["Action", "Fantasy"]);
  await mk("Mixed", ["Action", "Horror"]);
  await mk("Scary", ["Horror"]);
  await mk("Sweet", ["Romance"]);
  await mk("Untagged", []);
});
beforeEach(async () => {
  await resetDb();
  alice = await registerUser(app, "alice@example.com", "Alice");
  bob = await registerUser(app, "bob@example.com", "Bob");
  const aliceId = alice.res.body.user.id as string;
  await prisma.userLibraryEntry.createMany({
    data: [
      {
        userId: aliceId,
        titleId: ids.Fav!,
        status: "READING",
        isFavourite: true,
        lastReadChapterLabel: "Side Story 3",
      },
      { userId: aliceId, titleId: ids.Dropped!, status: "DROPPED" },
    ],
  });
});
afterAll(async () => {
  await clean();
  await prisma.$disconnect();
});

describe("auth", () => {
  it("requires login", async () => {
    expect((await request(app).get("/api/insights/recommendations")).status).toBe(401);
    expect((await request(app).get("/api/insights/stats")).status).toBe(401);
  });
});

describe("recommendations", () => {
  it("ranks by liked tags, penalises dropped tags, and excludes titles already in the library", async () => {
    const body = (await get(alice, "/api/insights/recommendations")).body;
    // Match (Action+Fantasy) first, Mixed (Action, minus Horror) second; Scary/Sweet/Untagged excluded.
    expect(names(body)).toEqual(["Match", "Mixed"]);
  });

  it("explains every recommendation", async () => {
    const [match, mixed] = (await get(alice, "/api/insights/recommendations")).body.results;
    expect(match.reasons[0]).toBe("Matches your interest in Action, Fantasy");
    expect(match.reasons).toContain('Shares tags with your favourite "Fav"');
    expect(match.matchedTags).toEqual(["Action", "Fantasy"]);
    expect(mixed.reasons[0]).toBe("Matches your interest in Action");
  });

  it("returns an honest empty result with a notice when there is nothing to learn from", async () => {
    const res = await get(bob, "/api/insights/recommendations");
    expect(res.body.results).toEqual([]);
    expect(res.body.notice).toMatch(/Add titles/);
  });

  it("is based only on the requesting user's library", async () => {
    const bobId = bob.res.body.user.id as string;
    await prisma.userLibraryEntry.create({
      data: { userId: bobId, titleId: ids.Sweet!, status: "COMPLETED" },
    });
    const bobRecs = (await get(bob, "/api/insights/recommendations")).body;
    expect(names(bobRecs)).toEqual([]); // no other Romance titles; Alice's taste does not leak in
    const aliceRecs = (await get(alice, "/api/insights/recommendations")).body;
    expect(names(aliceRecs)).not.toContain("Sweet");
  });

  it("respects the limit and rejects bad values", async () => {
    expect((await get(alice, "/api/insights/recommendations?limit=1")).body.results).toHaveLength(
      1,
    );
    expect((await get(alice, "/api/insights/recommendations?limit=0")).status).toBe(400);
  });

  it("never returns provider scores or averages", async () => {
    const text = JSON.stringify((await get(alice, "/api/insights/recommendations")).body);
    expect(text).not.toMatch(/score/i);
  });
});

describe("stats", () => {
  it("reports plain counts for the user's own library", async () => {
    const s = (await get(alice, "/api/insights/stats")).body;
    expect(s.total).toBe(2);
    expect(s.byStatus).toEqual({
      READING: 1,
      COMPLETED: 0,
      PLAN_TO_READ: 0,
      ON_HOLD: 0,
      DROPPED: 1,
    });
    expect(s.byFormat).toEqual({ MANHWA: 1, WEBTOON: 1 });
    expect(s.favourites).toBe(1);
    expect(s.withProgress).toBe(1);
    expect(s.topGenres).toEqual([
      { name: "Action", count: 1 },
      { name: "Fantasy", count: 1 },
      { name: "Horror", count: 1 },
    ]);
    expect(s).not.toHaveProperty("chaptersRead");
  });

  it("is zeroed for an empty library and isolated per user", async () => {
    const s = (await get(bob, "/api/insights/stats")).body;
    expect(s.total).toBe(0);
    expect(s.topGenres).toEqual([]);
    expect(s.favourites).toBe(0);
  });
});
