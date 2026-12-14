import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { makeApp, prisma, registerUser, resetDb } from "./helpers.js";

const app = makeApp();
let t1: string;
let t2: string;
type U = Awaited<ReturnType<typeof registerUser>>;
let alice: U;
let bob: U;

const as = (u: U) => ({
  get: (p: string) => request(app).get(p).set("Cookie", u.cookie),
  post: (p: string, b: object) =>
    request(app).post(p).set("Cookie", u.cookie).set("X-CSRF-Token", u.csrf).send(b),
  patch: (p: string, b: object) =>
    request(app).patch(p).set("Cookie", u.cookie).set("X-CSRF-Token", u.csrf).send(b),
  del: (p: string) => request(app).delete(p).set("Cookie", u.cookie).set("X-CSRF-Token", u.csrf),
});

beforeAll(async () => {
  await prisma.title.deleteMany();
  t1 = (await prisma.title.create({ data: { mainTitle: "Alpha" } })).id;
  t2 = (await prisma.title.create({ data: { mainTitle: "Beta" } })).id;
});
beforeEach(async () => {
  await resetDb();
  alice = await registerUser(app, "alice@example.com", "Alice");
  bob = await registerUser(app, "bob@example.com", "Bob");
});
afterAll(async () => {
  await resetDb();
  await prisma.title.deleteMany();
  await prisma.$disconnect();
});

describe("auth and CSRF", () => {
  it("requires login for every route", async () => {
    expect((await request(app).get("/api/library")).status).toBe(401);
    expect((await request(app).get("/api/library/continue")).status).toBe(401);
    expect((await request(app).post("/api/library").send({})).status).toBe(401);
  });
  it("requires a CSRF token on writes", async () => {
    const res = await request(app)
      .post("/api/library")
      .set("Cookie", alice.cookie)
      .send({ titleId: t1, status: "READING" });
    expect(res.status).toBe(403);
  });
});

describe("add / update / remove", () => {
  it("adds a title, enforces one entry per user and title, and sets start dates", async () => {
    const a = as(alice);
    const res = await a.post("/api/library", { titleId: t1, status: "READING" });
    expect(res.status).toBe(201);
    expect(res.body.entry).toMatchObject({
      titleId: t1,
      status: "READING",
      isFavourite: false,
      completedAt: null,
    });
    expect(res.body.entry.startedAt).not.toBeNull();
    expect((await a.post("/api/library", { titleId: t1, status: "DROPPED" })).status).toBe(409);
    expect(await prisma.userLibraryEntry.count({ where: { titleId: t1 } })).toBe(1);
  });

  it("rejects unknown titles, bad statuses and extra fields", async () => {
    const a = as(alice);
    expect(
      (
        await a.post("/api/library", {
          titleId: "44444444-4444-4444-8444-444444444444",
          status: "READING",
        })
      ).status,
    ).toBe(404);
    expect((await a.post("/api/library", { titleId: t1, status: "NOPE" })).status).toBe(400);
    expect(
      (
        await a.post("/api/library", {
          titleId: t1,
          status: "READING",
          userId: bob.res.body.user.id,
        })
      ).status,
    ).toBe(400);
  });

  it("changes status, sets and clears completedAt, and toggles favourite", async () => {
    const a = as(alice);
    await a.post("/api/library", { titleId: t1, status: "PLAN_TO_READ" });
    const done = await a.patch(`/api/library/${t1}`, { status: "COMPLETED", isFavourite: true });
    expect(done.body.entry).toMatchObject({ status: "COMPLETED", isFavourite: true });
    expect(done.body.entry.completedAt).not.toBeNull();
    expect(done.body.entry.startedAt).not.toBeNull();
    const back = await a.patch(`/api/library/${t1}`, { status: "READING" });
    expect(back.body.entry.completedAt).toBeNull();
  });

  it("removes an entry and 404s afterwards", async () => {
    const a = as(alice);
    await a.post("/api/library", { titleId: t1, status: "READING" });
    expect((await a.del(`/api/library/${t1}`)).status).toBe(204);
    expect((await a.del(`/api/library/${t1}`)).status).toBe(404);
    expect((await a.get(`/api/library/${t1}`)).status).toBe(404);
  });

  it("requires at least one field to patch", async () => {
    const a = as(alice);
    await a.post("/api/library", { titleId: t1, status: "READING" });
    expect((await a.patch(`/api/library/${t1}`, {})).status).toBe(400);
  });
});

describe("progress labels", () => {
  it("keeps non-integer and named labels exactly, with a sort value only when numeric", async () => {
    const a = as(alice);
    await a.post("/api/library", { titleId: t1, status: "READING" });
    const dec = await a.patch(`/api/library/${t1}`, { progress: "12.5" });
    expect(dec.body.entry).toMatchObject({
      lastReadChapterLabel: "12.5",
      lastReadChapterSortValue: 12.5,
    });
    const side = await a.patch(`/api/library/${t1}`, { progress: "  Side Story 3 " });
    expect(side.body.entry).toMatchObject({
      lastReadChapterLabel: "Side Story 3",
      lastReadChapterSortValue: null,
    });
    expect(side.body.entry.lastProgressUpdatedAt).not.toBeNull();
  });

  it("allows progress to move backwards and to be cleared", async () => {
    const a = as(alice);
    await a.post("/api/library", { titleId: t1, status: "READING", progress: "50" });
    const back = await a.patch(`/api/library/${t1}`, { progress: "10" });
    expect(back.body.entry.lastReadChapterSortValue).toBe(10);
    const cleared = await a.patch(`/api/library/${t1}`, { progress: null });
    expect(cleared.body.entry).toMatchObject({
      lastReadChapterLabel: null,
      lastReadChapterSortValue: null,
    });
  });

  it("rejects empty or oversized labels", async () => {
    const a = as(alice);
    await a.post("/api/library", { titleId: t1, status: "READING" });
    expect((await a.patch(`/api/library/${t1}`, { progress: "   " })).status).toBe(400);
    expect((await a.patch(`/api/library/${t1}`, { progress: "x".repeat(101) })).status).toBe(400);
  });
});

describe("list, filters and Continue Reading", () => {
  it("filters by status and favourite and paginates", async () => {
    const a = as(alice);
    await a.post("/api/library", { titleId: t1, status: "READING", isFavourite: true });
    await a.post("/api/library", { titleId: t2, status: "DROPPED" });
    const all = await a.get("/api/library?sort=title");
    expect(all.body.results.map((r: { mainTitle: string }) => r.mainTitle)).toEqual([
      "Alpha",
      "Beta",
    ]);
    expect((await a.get("/api/library?status=DROPPED")).body.results).toHaveLength(1);
    expect((await a.get("/api/library?favourite=true")).body.results[0].mainTitle).toBe("Alpha");
    expect((await a.get("/api/library?pageSize=1&page=2")).body.results).toHaveLength(1);
    expect((await a.get("/api/library?status=BAD")).status).toBe(400);
  });

  it("Continue Reading lists only READING titles, latest progress first", async () => {
    const a = as(alice);
    await a.post("/api/library", { titleId: t1, status: "READING", progress: "3" });
    await a.post("/api/library", { titleId: t2, status: "READING" });
    expect(
      (await a.get("/api/library/continue")).body.results.map(
        (r: { titleId: string }) => r.titleId,
      ),
    ).toEqual([t1, t2]);
    await a.patch(`/api/library/${t2}`, { progress: "1" });
    expect((await a.get("/api/library/continue")).body.results[0].titleId).toBe(t2);
    await a.patch(`/api/library/${t2}`, { status: "ON_HOLD" });
    expect(
      (await a.get("/api/library/continue")).body.results.map(
        (r: { titleId: string }) => r.titleId,
      ),
    ).toEqual([t1]);
  });
});

describe("ownership isolation", () => {
  it("never exposes or lets one user change another user's entries", async () => {
    const a = as(alice);
    const b = as(bob);
    await a.post("/api/library", { titleId: t1, status: "READING", progress: "7" });

    expect((await b.get("/api/library")).body.results).toEqual([]);
    expect((await b.get("/api/library/continue")).body.results).toEqual([]);
    expect((await b.get(`/api/library/${t1}`)).status).toBe(404);
    expect((await b.patch(`/api/library/${t1}`, { status: "DROPPED" })).status).toBe(404);
    expect((await b.del(`/api/library/${t1}`)).status).toBe(404);

    const mine = await a.get(`/api/library/${t1}`);
    expect(mine.body.entry).toMatchObject({ status: "READING", lastReadChapterLabel: "7" });
    // Bob can add the same title independently.
    expect((await b.post("/api/library", { titleId: t1, status: "PLAN_TO_READ" })).status).toBe(
      201,
    );
    expect((await a.get(`/api/library/${t1}`)).body.entry.status).toBe("READING");
  });
});
