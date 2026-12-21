import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { decideProgress, JUMP_THRESHOLD, type Decision } from "../src/extension/progress.js";
import { makeApp, prisma, registerUser, resetDb } from "./helpers.js";

describe("decideProgress (rules table)", () => {
  const pos = (label: string | null, sort: number | null = label === null ? null : Number(label)) => ({
    label,
    sort: Number.isFinite(sort) ? sort : null,
  });
  const inc = (label: string, sort: number | null = Number(label)) => ({
    label,
    sort: Number.isFinite(sort) ? sort : null,
  });
  const cases: [string, ReturnType<typeof pos>, ReturnType<typeof inc>, Decision][] = [
    ["same label", pos("12"), inc("12"), { kind: "NO_CHANGE" }],
    ["same number, different text", pos("12"), inc("Chapter 12", 12), { kind: "NO_CHANGE" }],
    ["same special label", pos("Side Story 3", null), inc("Side Story 3", null), { kind: "NO_CHANGE" }],
    ["next chapter", pos("12"), inc("13"), { kind: "APPLY" }],
    ["decimal step", pos("12"), inc("12.5"), { kind: "APPLY" }],
    ["forward by exactly the threshold", pos("12"), inc(String(12 + JUMP_THRESHOLD)), { kind: "APPLY" }],
    ["forward past the threshold", pos("12"), inc(String(13 + JUMP_THRESHOLD)), { kind: "CONFIRM", reason: "JUMP" }],
    ["backward by one", pos("12"), inc("11"), { kind: "CONFIRM", reason: "BACKWARD" }],
    ["backward by a decimal", pos("12.5"), inc("12.4"), { kind: "CONFIRM", reason: "BACKWARD" }],
    ["special after numeric", pos("12"), inc("Side Story 3", null), { kind: "CONFIRM", reason: "NOT_COMPARABLE" }],
    ["numeric after special", pos("Side Story 3", null), inc("12"), { kind: "CONFIRM", reason: "NOT_COMPARABLE" }],
    ["different specials", pos("Side Story 3", null), inc("Extra", null), { kind: "CONFIRM", reason: "NOT_COMPARABLE" }],
    ["first event, small number", pos(null), inc("3"), { kind: "APPLY" }],
    ["first event, exactly the threshold", pos(null), inc(String(JUMP_THRESHOLD)), { kind: "APPLY" }],
    ["first event, above the threshold", pos(null), inc(String(JUMP_THRESHOLD + 1)), { kind: "CONFIRM", reason: "JUMP" }],
    ["first event, special label", pos(null), inc("Prologue", null), { kind: "CONFIRM", reason: "NOT_COMPARABLE" }],
  ];
  it.each(cases)("%s", (_name, current, incoming, expected) => {
    expect(decideProgress(current, incoming)).toEqual(expected);
  });
});

const app = makeApp({ connectRateLimitMax: 1000 });
type U = { cookie: string; csrf: string };
let tokenA: string;
let tokenB: string;
let towerId: string;
let cafeId: string;

const as = (t: string) => ({ Authorization: `Bearer ${t}` });
const progress = (t: string, body: object) => request(app).post("/api/extension/progress").set(as(t)).send(body);
const ev = (chapterLabel: string, extra: object = {}) => ({ source: "dummy-reader", sourceTitleKey: "tower", chapterLabel, ...extra });
const userId = async (email: string) => (await prisma.user.findUniqueOrThrow({ where: { email } })).id;
async function pair(u: U) {
  const code = (await request(app).post("/api/extension/connection-codes").set("Cookie", u.cookie).set("X-CSRF-Token", u.csrf)).body.code;
  return (await request(app).post("/api/extension/connect").send({ code })).body.token as string;
}
async function link(t: string, titleId = towerId, key = "tower") {
  await request(app).put("/api/extension/links").set(as(t)).send({ source: "dummy-reader", sourceTitleKey: key, titleId });
}
async function entryOf(email: string, titleId = towerId) {
  return prisma.userLibraryEntry.findUnique({ where: { userId_titleId: { userId: await userId(email), titleId } } });
}
async function addEntry(email: string, data: object = {}) {
  await prisma.userLibraryEntry.create({ data: { userId: await userId(email), titleId: towerId, status: "READING", ...data } });
}

beforeEach(async () => {
  await resetDb();
  await prisma.title.deleteMany();
  towerId = (await prisma.title.create({ data: { mainTitle: "Tower of Ash" } })).id;
  cafeId = (await prisma.title.create({ data: { mainTitle: "Cafe Moonlight" } })).id;
  const a = (await registerUser(app, "a@example.com", "Alice")) as U;
  const b = (await registerUser(app, "b@example.com", "Bob")) as U;
  tokenA = await pair(a);
  tokenB = await pair(b);
});
afterAll(async () => {
  await resetDb();
  await prisma.title.deleteMany();
  await prisma.$disconnect();
});

describe("POST /progress: link and library prerequisites", () => {
  it("asks for a link instead of guessing, even when a title has the same name", async () => {
    const res = await progress(tokenA, ev("3"));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ result: "NEEDS_LINK" });
    expect(await prisma.extensionTitleLink.count()).toBe(0);
    expect(await prisma.userLibraryEntry.count()).toBe(0);
  });

  it("asks before adding a linked title that is not in the library, and adds nothing", async () => {
    await link(tokenA);
    const res = await progress(tokenA, ev("3"));
    expect(res.body).toMatchObject({ result: "NEEDS_ADD", title: { id: towerId, mainTitle: "Tower of Ash" } });
    expect(await prisma.userLibraryEntry.count()).toBe(0);
  });

  it("records progress only after the user adds the title, via the separate add call", async () => {
    await link(tokenA);
    const add = await request(app).post("/api/extension/library").set(as(tokenA)).send({ titleId: towerId, status: "READING" });
    expect(add.status).toBe(201);
    expect(add.body.entry).toMatchObject({ status: "READING", lastReadChapterLabel: null });
    expect((await progress(tokenA, ev("3"))).body.result).toBe("APPLIED");
    expect((await entryOf("a@example.com"))?.lastReadChapterLabel).toBe("3");
  });

  it("add: validates, refuses duplicates and unknown titles, and is scoped to the token's user", async () => {
    const add = (body: object, t = tokenA) => request(app).post("/api/extension/library").set(as(t)).send(body);
    expect((await add({ titleId: towerId, status: "READING", userId: "x" })).status).toBe(400);
    expect((await add({ titleId: towerId, status: "NOPE" })).status).toBe(400);
    expect((await add({ titleId: "d0000000-0000-4000-8000-000000000000", status: "READING" })).status).toBe(404);
    expect((await add({ titleId: towerId, status: "PLAN_TO_READ" })).status).toBe(201);
    expect((await add({ titleId: towerId, status: "READING" })).status).toBe(409);
    expect(await prisma.userLibraryEntry.count({ where: { userId: await userId("b@example.com") } })).toBe(0);
    expect((await add({ titleId: towerId, status: "READING" }, tokenB)).status).toBe(201);
  });
});

describe("POST /progress: applying and confirming", () => {
  beforeEach(async () => {
    await link(tokenA);
    await addEntry("a@example.com", { lastReadChapterLabel: "12", lastReadChapterSortValue: 12 });
  });

  it("applies a normal step and keeps the label exactly as sent", async () => {
    const res = await progress(tokenA, ev("12.5"));
    expect(res.body).toMatchObject({ result: "APPLIED", current: "12", incoming: "12.5" });
    expect(res.body.entry).toMatchObject({ lastReadChapterLabel: "12.5", lastReadChapterSortValue: 12.5 });
    expect((await entryOf("a@example.com"))?.lastProgressUpdatedAt).not.toBeNull();
  });

  it("is idempotent: refreshes and duplicate events change nothing", async () => {
    const before = await entryOf("a@example.com");
    for (const label of ["12", "Chapter 12", "12"]) {
      expect((await progress(tokenA, ev(label))).body.result).toBe("NO_CHANGE");
    }
    expect(await entryOf("a@example.com")).toEqual(before);
  });

  it("does not apply a backward move, a big jump or an incomparable label without confirmation", async () => {
    for (const [label, reason] of [["11", "BACKWARD"], ["40", "JUMP"], ["Side Story 3", "NOT_COMPARABLE"]] as const) {
      const res = await progress(tokenA, ev(label));
      expect(res.body).toMatchObject({ result: "NEEDS_CONFIRMATION", reason, current: "12", incoming: label });
    }
    expect((await entryOf("a@example.com"))?.lastReadChapterLabel).toBe("12");
  });

  it("applies a risky change only when confirmed against the progress that was shown", async () => {
    const asked = await progress(tokenA, ev("40"));
    const ok = await progress(tokenA, ev("40", { confirm: { current: asked.body.current } }));
    expect(ok.body).toMatchObject({ result: "APPLIED", current: "12", incoming: "40" });
    expect((await entryOf("a@example.com"))?.lastReadChapterLabel).toBe("40");
    // Backward, confirmed.
    expect((await progress(tokenA, ev("39", { confirm: { current: "40" } }))).body.result).toBe("APPLIED");
  });

  it("a stale confirmation asks again instead of applying", async () => {
    await prisma.userLibraryEntry.updateMany({ data: { lastReadChapterLabel: "30", lastReadChapterSortValue: 30 } });
    const res = await progress(tokenA, ev("40", { confirm: { current: "12" } })); // user saw 12; now 30
    expect(res.body).toMatchObject({ result: "NEEDS_CONFIRMATION", current: "30" });
    expect((await entryOf("a@example.com"))?.lastReadChapterLabel).toBe("30");
  });

  it("a confirmation never turns an unlinked or missing library entry into a write", async () => {
    await prisma.extensionTitleLink.deleteMany();
    expect((await progress(tokenA, ev("40", { confirm: { current: "12" } }))).body.result).toBe("NEEDS_LINK");
    await link(tokenA);
    await prisma.userLibraryEntry.deleteMany();
    expect((await progress(tokenA, ev("40", { confirm: { current: null } }))).body.result).toBe("NEEDS_ADD");
    expect(await prisma.userLibraryEntry.count()).toBe(0);
  });

  it("confirm is not needed (and not harmful) for a normal step", async () => {
    expect((await progress(tokenA, ev("13", { confirm: { current: "anything" } }))).body.result).toBe("APPLIED");
  });

  it("does not change the status, started or completed dates", async () => {
    await prisma.userLibraryEntry.updateMany({ data: { status: "PLAN_TO_READ" } });
    await progress(tokenA, ev("13"));
    expect(await entryOf("a@example.com")).toMatchObject({ status: "PLAN_TO_READ", startedAt: null, completedAt: null });
  });

  it("two simultaneous identical events apply once", async () => {
    const [x, y] = await Promise.all([progress(tokenA, ev("14")), progress(tokenA, ev("14"))]);
    expect([x.body.result, y.body.result].sort()).toEqual(["APPLIED", "NO_CHANGE"]);
    expect((await entryOf("a@example.com"))?.lastReadChapterLabel).toBe("14");
  });
});

describe("POST /progress: first event and special labels", () => {
  beforeEach(async () => {
    await link(tokenA);
    await addEntry("a@example.com");
  });
  it("applies a small first chapter and asks about a large one or a special label", async () => {
    expect((await progress(tokenA, ev("40"))).body).toMatchObject({ result: "NEEDS_CONFIRMATION", reason: "JUMP", current: null });
    expect((await progress(tokenA, ev("Prologue"))).body).toMatchObject({ result: "NEEDS_CONFIRMATION", reason: "NOT_COMPARABLE" });
    expect((await progress(tokenA, ev("2"))).body.result).toBe("APPLIED");
  });
  it("a confirmed special label is stored verbatim without a sort value", async () => {
    const res = await progress(tokenA, ev("Side Story 3", { confirm: { current: null } }));
    expect(res.body.result).toBe("APPLIED");
    expect(await entryOf("a@example.com")).toMatchObject({ lastReadChapterLabel: "Side Story 3", lastReadChapterSortValue: null });
  });
});

describe("POST /progress: ownership and validation", () => {
  it("only ever touches the token owner's entry", async () => {
    await link(tokenA);
    await addEntry("a@example.com", { lastReadChapterLabel: "5", lastReadChapterSortValue: 5 });
    await addEntry("b@example.com", { lastReadChapterLabel: "9", lastReadChapterSortValue: 9 });
    expect((await progress(tokenA, ev("6"))).body.result).toBe("APPLIED");
    expect((await entryOf("b@example.com"))?.lastReadChapterLabel).toBe("9");
    // Bob has no link for this site title, so his event cannot reach Alice's link or entry.
    expect((await progress(tokenB, ev("6"))).body.result).toBe("NEEDS_LINK");
    expect((await entryOf("a@example.com"))?.lastReadChapterLabel).toBe("6");
  });

  it("rejects bad requests and requires a token", async () => {
    expect((await progress(tokenA, ev(""))).status).toBe(400);
    expect((await progress(tokenA, ev("   "))).body.error.code).toBe("INVALID_CHAPTER");
    expect((await progress(tokenA, ev("x".repeat(150)))).status).toBe(400);
    expect((await progress(tokenA, { ...ev("3"), source: "real-site" })).status).toBe(400);
    expect((await progress(tokenA, { ...ev("3"), userId: "x" })).status).toBe(400);
    expect((await progress(tokenA, { ...ev("3"), pageText: "chapter content" })).status).toBe(400);
    expect((await request(app).post("/api/extension/progress").send(ev("3"))).status).toBe(401);
  });
});
