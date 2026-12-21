import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { makeApp, prisma, registerUser, resetDb } from "./helpers.js";

const app = makeApp({ connectRateLimitMax: 1000 });
type U = { cookie: string; csrf: string };

let a: U;
let b: U;
let tokenA: string;
let tokenB: string;
let towerId: string;
let cafeId: string;
let ghostId: string;

const as = (t: string) => ({ Authorization: `Bearer ${t}` });
const get = (path: string, t?: string) => {
  const r = request(app).get(`/api/extension${path}`);
  return t ? r.set(as(t)) : r;
};
const put = (body: object, t?: string) => {
  const r = request(app).put("/api/extension/links");
  return (t ? r.set(as(t)) : r).send(body);
};
async function pair(u: U) {
  const code = (await request(app).post("/api/extension/connection-codes").set("Cookie", u.cookie).set("X-CSRF-Token", u.csrf)).body.code;
  return (await request(app).post("/api/extension/connect").send({ code })).body.token as string;
}
const userId = async (email: string) => (await prisma.user.findUniqueOrThrow({ where: { email } })).id;

beforeEach(async () => {
  await resetDb();
  await prisma.title.deleteMany();
  towerId = (await prisma.title.create({ data: { mainTitle: "Tower of Ash", alternativeTitles: { create: [{ name: "Ash Tower" }] } } })).id;
  cafeId = (await prisma.title.create({ data: { mainTitle: "Cafe Moonlight" } })).id;
  ghostId = (await prisma.title.create({ data: { mainTitle: "Ghost Academy" } })).id;
  a = (await registerUser(app, "a@example.com", "Alice")) as U;
  b = (await registerUser(app, "b@example.com", "Bob")) as U;
  tokenA = await pair(a);
  tokenB = await pair(b);
});
afterAll(async () => {
  await resetDb();
  await prisma.title.deleteMany();
  await prisma.$disconnect();
});

describe("token requirement", () => {
  it("every extension data route rejects missing tokens and website sessions", async () => {
    for (const [method, path] of [
      ["get", "/continue"],
      ["get", "/titles/search?q=tower"],
      ["get", "/links"],
      ["put", "/links"],
      ["delete", "/links/d0000000-0000-4000-8000-000000000000"],
    ] as const) {
      const none = await request(app)[method](`/api/extension${path}`).send({});
      expect(none.status, `${method} ${path}`).toBe(401);
      const cookie = await request(app)[method](`/api/extension${path}`).set("Cookie", a.cookie).set("X-CSRF-Token", a.csrf).send({});
      expect(cookie.status, `${method} ${path} cookie`).toBe(401);
    }
  });

  it("is rate limited per route group", async () => {
    const limited = makeApp({ deviceRateLimitMax: 2 });
    for (let i = 0; i < 2; i++) expect((await request(limited).get("/api/extension/continue").set(as(tokenA))).status).toBe(200);
    expect((await request(limited).get("/api/extension/continue").set(as(tokenA))).status).toBe(429);
  });
});

describe("GET /continue", () => {
  it("returns only the token owner's reading entries, most recent progress first", async () => {
    const aId = await userId("a@example.com");
    const bId = await userId("b@example.com");
    await prisma.userLibraryEntry.createMany({
      data: [
        { userId: aId, titleId: towerId, status: "READING", lastReadChapterLabel: "10", lastReadChapterSortValue: 10, lastProgressUpdatedAt: new Date(Date.now() - 60_000) },
        { userId: aId, titleId: cafeId, status: "READING", lastReadChapterLabel: "3", lastReadChapterSortValue: 3, lastProgressUpdatedAt: new Date() },
        { userId: aId, titleId: ghostId, status: "COMPLETED" },
        { userId: bId, titleId: ghostId, status: "READING", lastReadChapterLabel: "99" },
      ],
    });
    const res = await get("/continue", tokenA);
    expect(res.status).toBe(200);
    expect(res.body.results.map((r: { mainTitle: string }) => r.mainTitle)).toEqual(["Cafe Moonlight", "Tower of Ash"]);
    expect(res.body.results[0]).toMatchObject({ lastReadChapterLabel: "3", status: "READING" });
    expect(JSON.stringify(res.body)).not.toMatch(/"lastReadChapterLabel":"99"|example\.com/);
    expect(res.body.results.some((r: { mainTitle: string }) => r.mainTitle === "Ghost Academy")).toBe(false);
    expect((await get("/continue", tokenB)).body.results.map((r: { mainTitle: string }) => r.mainTitle)).toEqual(["Ghost Academy"]);
  });

  it("is empty for a user with nothing in progress", async () => {
    expect((await get("/continue", tokenA)).body.results).toEqual([]);
  });
});

describe("GET /titles/search", () => {
  it("suggests by main or alternative name, with an inLibrary flag, and adds nothing", async () => {
    await prisma.userLibraryEntry.create({ data: { userId: await userId("a@example.com"), titleId: towerId, status: "READING" } });
    const byAlias = await get("/titles/search?q=ash%20tower", tokenA);
    expect(byAlias.body.results).toEqual([{ id: towerId, mainTitle: "Tower of Ash", formatType: "UNKNOWN", inLibrary: true }]);
    const other = await get("/titles/search?q=ash%20tower", tokenB);
    expect(other.body.results[0].inLibrary).toBe(false); // per user
    expect(await prisma.userLibraryEntry.count()).toBe(1);
  });

  it("validates the query and treats wildcards literally", async () => {
    expect((await get("/titles/search", tokenA)).status).toBe(400);
    expect((await get("/titles/search?q=a", tokenA)).status).toBe(400);
    expect((await get("/titles/search?q=%25%25", tokenA)).body.results).toEqual([]);
    expect((await get("/titles/search?q=__", tokenA)).body.results).toEqual([]);
  });
});

describe("title links", () => {
  const body = (over: object = {}) => ({ source: "dummy-reader", sourceTitleKey: "tower-of-ash", titleId: towerId, ...over });

  it("start empty: an unknown site title is never linked automatically", async () => {
    // A title with an identical name still has no link until the user confirms one.
    const res = await get("/links?source=dummy-reader&key=tower-of-ash", tokenA);
    expect(res.body).toEqual({ link: null });
    expect(await prisma.extensionTitleLink.count()).toBe(0);
  });

  it("are created only by an explicit request, and do not add the title to the library", async () => {
    const res = await put(body(), tokenA);
    expect(res.status).toBe(200);
    expect(res.body.link).toMatchObject({ source: "dummy-reader", sourceTitleKey: "tower-of-ash", title: { id: towerId, mainTitle: "Tower of Ash" }, inLibrary: false });
    expect(await prisma.userLibraryEntry.count()).toBe(0);
    const found = await get("/links?source=dummy-reader&key=tower-of-ash", tokenA);
    expect(found.body.link.title.id).toBe(towerId);
  });

  it("reports whether the linked title is already in the library", async () => {
    await prisma.userLibraryEntry.create({ data: { userId: await userId("a@example.com"), titleId: towerId, status: "PLAN_TO_READ" } });
    expect((await put(body(), tokenA)).body.link.inLibrary).toBe(true);
  });

  it("replace an earlier link for the same site title instead of duplicating it", async () => {
    await put(body(), tokenA);
    const res = await put(body({ titleId: cafeId }), tokenA);
    expect(res.body.link.title.id).toBe(cafeId);
    expect(await prisma.extensionTitleLink.count()).toBe(1);
  });

  it("are private to each user", async () => {
    await put(body(), tokenA);
    expect((await get("/links?source=dummy-reader&key=tower-of-ash", tokenB)).body.link).toBeNull();
    expect((await get("/links", tokenB)).body.results).toEqual([]);
    expect((await get("/links", tokenA)).body.results).toHaveLength(1);
    await put(body({ titleId: cafeId }), tokenB);
    expect((await get("/links?source=dummy-reader&key=tower-of-ash", tokenA)).body.link.title.id).toBe(towerId);
  });

  it("validate the source, the title and the body", async () => {
    expect((await put(body({ source: "some-real-site" }), tokenA)).status).toBe(400);
    expect((await put(body({ titleId: "not-a-uuid" }), tokenA)).status).toBe(400);
    expect((await put(body({ titleId: "d0000000-0000-4000-8000-000000000000" }), tokenA)).status).toBe(404);
    expect((await put(body({ userId: "x" }), tokenA)).status).toBe(400);
    expect((await put(body({ sourceTitleKey: "  " }), tokenA)).status).toBe(400);
    expect((await get("/links?source=some-real-site&key=x", tokenA)).status).toBe(400);
    expect(await prisma.extensionTitleLink.count()).toBe(0);
  });

  it("can be removed by their owner only", async () => {
    await put(body(), tokenA);
    const id = (await prisma.extensionTitleLink.findFirstOrThrow()).id;
    expect((await request(app).delete(`/api/extension/links/${id}`).set(as(tokenB))).status).toBe(404);
    expect(await prisma.extensionTitleLink.count()).toBe(1);
    expect((await request(app).delete(`/api/extension/links/${id}`).set(as(tokenA))).status).toBe(204);
    expect(await prisma.extensionTitleLink.count()).toBe(0);
  });

  it("disappear with their title", async () => {
    await put(body(), tokenA);
    await prisma.title.delete({ where: { id: towerId } });
    expect(await prisma.extensionTitleLink.count()).toBe(0);
  });
});

describe("manual progress fallback and disconnect", () => {
  const patch = (t: string, titleId: string, body: object) =>
    request(app).patch(`/api/extension/library/${titleId}`).set(as(t)).send(body);
  const addEntry = async (email: string, data: object = {}) =>
    prisma.userLibraryEntry.create({
      data: { userId: await userId(email), titleId: towerId, status: "ON_HOLD", ...data },
    });

  it("sets progress on the user's own entry, any label, backwards allowed, status untouched", async () => {
    await addEntry("a@example.com", { lastReadChapterLabel: "50", lastReadChapterSortValue: 50 });
    const back = await patch(tokenA, towerId, { progress: "12" });
    expect(back.status).toBe(200);
    expect(back.body.entry).toMatchObject({ lastReadChapterLabel: "12", lastReadChapterSortValue: 12, status: "ON_HOLD" });
    const special = await patch(tokenA, towerId, { progress: "Side Story 3" });
    expect(special.body.entry).toMatchObject({ lastReadChapterLabel: "Side Story 3", lastReadChapterSortValue: null });
  });

  it("never touches another user's entry or creates one", async () => {
    await addEntry("b@example.com", { lastReadChapterLabel: "9", lastReadChapterSortValue: 9 });
    expect((await patch(tokenA, towerId, { progress: "20" })).status).toBe(404);
    expect((await prisma.userLibraryEntry.findFirstOrThrow()).lastReadChapterLabel).toBe("9");
    expect(await prisma.userLibraryEntry.count()).toBe(1);
  });

  it("validates the id and the body, and needs a token", async () => {
    await addEntry("a@example.com");
    expect((await patch(tokenA, "not-a-uuid", { progress: "1" })).status).toBe(404);
    expect((await patch(tokenA, towerId, { progress: "   " })).body.error.code).toBe("INVALID_CHAPTER");
    expect((await patch(tokenA, towerId, { progress: "1", status: "COMPLETED" })).status).toBe(400);
    expect((await patch(tokenA, towerId, {})).status).toBe(400);
    expect((await request(app).patch(`/api/extension/library/${towerId}`).send({ progress: "1" })).status).toBe(401);
  });

  describe("switch to Reading", () => {
    const start = (t: string, titleId: string) =>
      request(app).post(`/api/extension/library/${titleId}/start-reading`).set(as(t));

    it("moves Plan to read to Reading and sets the start date once", async () => {
      await addEntry("a@example.com", { status: "PLAN_TO_READ" });
      const r = await start(tokenA, towerId);
      expect(r.status).toBe(200);
      expect(r.body.entry.status).toBe("READING");
      const row = await prisma.userLibraryEntry.findFirstOrThrow();
      expect(row.startedAt).not.toBeNull();
      const again = await start(tokenA, towerId); // already Reading: no change, no error
      expect(again.status).toBe(200);
      expect((await prisma.userLibraryEntry.findFirstOrThrow()).startedAt).toEqual(row.startedAt);
    });

    it("refuses every other status and leaves it unchanged", async () => {
      for (const status of ["ON_HOLD", "DROPPED", "COMPLETED"] as const) {
        await prisma.userLibraryEntry.deleteMany();
        await addEntry("a@example.com", { status });
        const r = await start(tokenA, towerId);
        expect(r.status, status).toBe(409);
        expect((await prisma.userLibraryEntry.findFirstOrThrow()).status).toBe(status);
      }
    });

    it("only touches the token owner's own entry", async () => {
      await addEntry("b@example.com", { status: "PLAN_TO_READ" });
      expect((await start(tokenA, towerId)).status).toBe(404);
      expect((await prisma.userLibraryEntry.findFirstOrThrow()).status).toBe("PLAN_TO_READ");
      expect((await start(tokenA, "not-a-uuid")).status).toBe(404);
      expect((await request(app).post(`/api/extension/library/${towerId}/start-reading`)).status).toBe(401);
    });
  });

  it("disconnect revokes this device's token only", async () => {
    expect((await request(app).post("/api/extension/disconnect").set(as(tokenA))).status).toBe(204);
    expect((await get("/me", tokenA)).status).toBe(401);
    expect((await get("/me", tokenB)).status).toBe(200);
    expect((await request(app).post("/api/extension/disconnect")).status).toBe(401);
  });
});
