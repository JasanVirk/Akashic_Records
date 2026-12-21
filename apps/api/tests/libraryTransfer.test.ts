import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { exportCsv, parseAkashicCsv, parseMalXml } from "../src/transfer/format.js";
import { makeApp, prisma, registerUser, resetDb } from "./helpers.js";

const app = makeApp({ transferRateLimitMax: 1000 });
type U = { cookie: string; csrf: string };

const send = (path: string, u: U, body: unknown) =>
  request(app).post(`/api/library-transfer/${path}`).set("Cookie", u.cookie).set("X-CSRF-Token", u.csrf).send(body as object);

const mal = (items: string) => `<?xml version="1.0" encoding="UTF-8" ?>
<myanimelist><myinfo><user_export_type>2</user_export_type></myinfo>${items}</myanimelist>`;
const malItem = (o: { id?: string; title: string; status?: string; read?: number; score?: number }) => `
<manga><manga_mangadb_id>${o.id ?? "1"}</manga_mangadb_id><manga_title>${o.title}</manga_title>
<my_read_chapters>${o.read ?? 0}</my_read_chapters><my_start_date>2021-03-04</my_start_date>
<my_finish_date>0000-00-00</my_finish_date><my_score>${o.score ?? 0}</my_score>
<my_status>${o.status ?? "Reading"}</my_status></manga>`;

let a: U;
let b: U;
let towerId: string;
let cafeId: string;

beforeEach(async () => {
  await resetDb();
  await prisma.title.deleteMany();
  const tower = await prisma.title.create({
    data: {
      mainTitle: "Tower of Ash",
      alternativeTitles: { create: [{ name: "Ash Tower", language: "en" }] },
      mappings: { create: [{ provider: "MANGADEX", externalId: "md-tower", externalUrl: "https://x/t" }] },
    },
  });
  const cafe = await prisma.title.create({
    data: {
      mainTitle: "Cafe Moonlight",
      mappings: { create: [{ provider: "MYANIMELIST", externalId: "777", externalUrl: "https://x/c" }] },
    },
  });
  towerId = tower.id;
  cafeId = cafe.id;
  a = (await registerUser(app, "a@example.com", "A")) as U;
  b = (await registerUser(app, "b@example.com", "B")) as U;
});
afterAll(async () => {
  await resetDb();
  await prisma.title.deleteMany();
  await prisma.$disconnect();
});

async function libraryOf(email: string) {
  return prisma.userLibraryEntry.findMany({ where: { user: { email } }, orderBy: { titleId: "asc" } });
}

describe("export", () => {
  it("requires a session", async () => {
    expect((await request(app).get("/api/library-transfer/export")).status).toBe(401);
  });

  it("contains only the signed-in user's entries and no account data", async () => {
    await prisma.userLibraryEntry.create({
      data: { userId: (await prisma.user.findUniqueOrThrow({ where: { email: "a@example.com" } })).id, titleId: towerId, status: "READING", lastReadChapterLabel: "12.5", lastReadChapterSortValue: 12.5, isFavourite: true },
    });
    await prisma.userLibraryEntry.create({
      data: { userId: (await prisma.user.findUniqueOrThrow({ where: { email: "b@example.com" } })).id, titleId: cafeId, status: "COMPLETED" },
    });
    const res = await request(app).get("/api/library-transfer/export").set("Cookie", a.cookie);
    expect(res.status).toBe(200);
    expect(res.headers["content-disposition"]).toMatch(/attachment; filename="akashic-library-.*\.json"/);
    expect(res.headers["cache-control"]).toBe("no-store");
    const doc = JSON.parse(res.text);
    expect(doc).toMatchObject({ format: "akashic-records-library", version: 1 });
    expect(doc.entries).toHaveLength(1);
    expect(doc.entries[0]).toMatchObject({ mainTitle: "Tower of Ash", progress: "12.5", isFavourite: true, externalIds: { mangadex: "md-tower" } });
    expect(res.text).not.toMatch(/a@example\.com|b@example\.com|password|userId/i);
  });

  it("exports CSV and neutralises spreadsheet formulas", async () => {
    const csv = exportCsv([
      { titleId: "t", mainTitle: '=HYPERLINK("x")', mangadexId: null, myanimelistId: null, status: "READING", progress: null, startedAt: null, completedAt: null, isFavourite: false },
    ]);
    expect(csv.split("\r\n")[1]).toContain(`"'=HYPERLINK(""x"")"`);
    // ...and the importer reads it back unchanged.
    expect(parseAkashicCsv(csv).rows[0]?.title).toBe('=HYPERLINK("x")');
    const res = await request(app).get("/api/library-transfer/export?format=csv").set("Cookie", a.cookie);
    expect(res.headers["content-type"]).toMatch(/text\/csv/);
    expect(res.text.startsWith("title_id,title,")).toBe(true);
  });
});

describe("import from an Akashic export", () => {
  async function exportOf(u: U, format: "json" | "csv") {
    return (await request(app).get(`/api/library-transfer/export?format=${format}`).set("Cookie", u.cookie)).text;
  }
  const userId = async (email: string) => (await prisma.user.findUniqueOrThrow({ where: { email } })).id;

  it("round-trips through preview and commit, for JSON and CSV", async () => {
    await prisma.userLibraryEntry.createMany({
      data: [
        { userId: await userId("a@example.com"), titleId: towerId, status: "READING", lastReadChapterLabel: "30", lastReadChapterSortValue: 30 },
        { userId: await userId("a@example.com"), titleId: cafeId, status: "PLAN_TO_READ", isFavourite: true },
      ],
    });
    for (const [format, key] of [["json", "akashic-json"], ["csv", "akashic-csv"]] as const) {
      await prisma.userLibraryEntry.deleteMany({ where: { userId: await userId("b@example.com") } });
      const content = await exportOf(a, format);
      const preview = await send("preview", b, { format: key, content });
      expect(preview.status).toBe(200);
      expect(preview.body.summary).toMatchObject({ create: 2, conflict: 0, unmatched: 0 });
      expect(await libraryOf("b@example.com")).toHaveLength(0); // preview changes nothing
      const commit = await send("commit", b, { format: key, content });
      expect(commit.body).toMatchObject({ created: 2, replaced: 0, kept: 0 });
      const mine = await libraryOf("b@example.com");
      expect(mine.find((e) => e.titleId === towerId)).toMatchObject({ status: "READING", lastReadChapterLabel: "30" });
      expect(mine.find((e) => e.titleId === cafeId)?.isFavourite).toBe(true);
    }
  });

  it("keeps existing entries by default and replaces only when asked", async () => {
    const bId = await userId("b@example.com");
    await prisma.userLibraryEntry.create({
      data: { userId: bId, titleId: towerId, status: "COMPLETED", lastReadChapterLabel: "100", lastReadChapterSortValue: 100 },
    });
    const file = JSON.stringify({
      format: "akashic-records-library", version: 1, exportedAt: new Date().toISOString(),
      entries: [{ titleId: towerId, mainTitle: "Tower of Ash", status: "READING", progress: "5" }],
    });
    const preview = await send("preview", b, { format: "akashic-json", content: file });
    expect(preview.body.summary.conflict).toBe(1);
    expect(preview.body.rows[0]).toMatchObject({ action: "conflict", progressBackwards: true, existing: { status: "COMPLETED", progress: "100" } });

    const keep = await send("commit", b, { format: "akashic-json", content: file });
    expect(keep.body).toMatchObject({ created: 0, replaced: 0, kept: 1 });
    expect((await libraryOf("b@example.com"))[0]).toMatchObject({ status: "COMPLETED", lastReadChapterLabel: "100" });

    const replace = await send("commit", b, { format: "akashic-json", content: file, decisions: { "0": "replace" } });
    expect(replace.body).toMatchObject({ replaced: 1, kept: 0 });
    expect((await libraryOf("b@example.com"))[0]).toMatchObject({ status: "READING", lastReadChapterLabel: "5", completedAt: null });
  });

  it("never imports for another user: user ids and emails in a file are ignored", async () => {
    const aId = await userId("a@example.com");
    const file = JSON.stringify({
      format: "akashic-records-library", version: 1, userId: aId, email: "a@example.com",
      entries: [{ titleId: towerId, mainTitle: "Tower of Ash", status: "READING", userId: aId }],
    });
    const res = await send("commit", b, { format: "akashic-json", content: file });
    expect(res.body.created).toBe(1);
    expect(await libraryOf("a@example.com")).toHaveLength(0);
    expect(await libraryOf("b@example.com")).toHaveLength(1);
  });

  it("rejects wrong files, wrong versions, extra request fields and missing CSRF", async () => {
    const bad = async (content: string, format = "akashic-json") => send("preview", b, { format, content });
    expect((await bad("not json")).body.error.code).toBe("INVALID_FILE");
    expect((await bad(JSON.stringify({ format: "other", version: 1, entries: [] }))).body.error.code).toBe("INVALID_FILE");
    expect((await bad(JSON.stringify({ format: "akashic-records-library", version: 2, entries: [] }))).body.error.code).toBe("UNSUPPORTED_VERSION");
    expect((await bad("a,b\n1,2", "akashic-csv")).body.error.code).toBe("INVALID_FILE");
    expect((await send("preview", b, { format: "akashic-json", content: "{}", userId: "x" })).status).toBe(400);
    const noCsrf = await request(app).post("/api/library-transfer/preview").set("Cookie", b.cookie).send({ format: "akashic-json", content: "{}" });
    expect(noCsrf.status).toBe(403);
    expect((await request(app).post("/api/library-transfer/preview").send({})).status).toBe(401);
  });

  it("reports per-row errors without stopping the import", async () => {
    const file = JSON.stringify({
      format: "akashic-records-library", version: 1,
      entries: [
        { titleId: towerId, mainTitle: "Tower of Ash", status: "READING" },
        { mainTitle: "Broken", status: "NOT_A_STATUS" },
        { mainTitle: "Nowhere Title", status: "READING" },
      ],
    });
    const res = await send("commit", b, { format: "akashic-json", content: file });
    expect(res.body.created).toBe(1);
    expect(res.body.skipped).toMatchObject({ invalid: 1, unmatched: 1 });
    expect(res.body.errors[0]).toMatchObject({ index: 1, title: "Broken" });
    expect(res.body.unmatched[0]).toMatchObject({ title: "Nowhere Title", reason: "unmatched" });
  });
});

describe("import from a MyAnimeList export", () => {
  it("parses the fields it uses and lists the ones it ignores", () => {
    const parsed = parseMalXml(
      mal(malItem({ id: "9", title: "A &amp; B", status: "Plan to Read", score: 8 }) + malItem({ title: "C", status: "On-Hold", read: 12 })),
    );
    expect(parsed.rows[0]).toMatchObject({ title: "A & B", status: "PLAN_TO_READ", myanimelistId: "9", progress: null });
    expect(parsed.rows[0]?.startedAt?.toISOString()).toBe("2021-03-04T00:00:00.000Z");
    expect(parsed.rows[0]?.completedAt).toBeNull(); // 0000-00-00
    expect(parsed.rows[1]).toMatchObject({ status: "ON_HOLD", progress: "12" });
    expect(parsed.ignoredFields).toEqual(["my_score"]);
  });

  it("does not resolve entities or doctypes", () => {
    const xml = `<?xml version="1.0"?><!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><myanimelist><manga><manga_title>&e;</manga_title><my_status>Reading</my_status></manga></myanimelist>`;
    expect(parseMalXml(xml).rows[0]?.title).toBe("&e;");
  });

  it("rejects anime exports and unrelated XML", () => {
    expect(() => parseMalXml("<foo/>")).toThrow(/MyAnimeList/);
    expect(() => parseMalXml(mal("<anime><series_title>x</series_title></anime>"))).toThrow(/anime/);
  });

  it("matches by MyAnimeList id, then alias, and reports the rest", async () => {
    const content = mal(
      malItem({ id: "777", title: "Totally Different Name", status: "Completed", read: 80 }) +
        malItem({ id: "5", title: "ash tower", status: "Reading", read: 3 }) +
        malItem({ id: "6", title: "Unknown Series", status: "Dropped" }),
    );
    const preview = await send("preview", a, { format: "mal-xml", content });
    expect(preview.body.rows.map((r: { action: string; match: { by?: string } }) => [r.action, r.match.by])).toEqual([
      ["create", "provider-id"], ["create", "title"], ["unmatched", undefined],
    ]);
    expect(preview.body.ignoredFields).toEqual([]);
    const commit = await send("commit", a, { format: "mal-xml", content });
    expect(commit.body).toMatchObject({ created: 2, skipped: { unmatched: 1 } });
    const mine = await libraryOf("a@example.com");
    expect(mine.find((e) => e.titleId === cafeId)).toMatchObject({ status: "COMPLETED", lastReadChapterLabel: "80", isFavourite: false });
    expect(mine.find((e) => e.titleId === towerId)).toMatchObject({ status: "READING", lastReadChapterLabel: "3" });
    // No title was created from the file: the catalogue is unchanged.
    expect(await prisma.title.count()).toBe(2);
  });

  it("flags ambiguous names and duplicate rows instead of guessing", async () => {
    await prisma.title.create({ data: { mainTitle: "Twin" } });
    await prisma.title.create({ data: { mainTitle: "twin" } });
    const content = mal(
      malItem({ title: "Twin" }) + malItem({ title: "Tower of Ash" }) + malItem({ title: "Ash Tower" }),
    );
    const res = await send("preview", a, { format: "mal-xml", content });
    expect(res.body.rows.map((r: { action: string }) => r.action)).toEqual(["ambiguous", "create", "duplicate"]);
    expect(res.body.summary).toMatchObject({ create: 1, ambiguous: 1, duplicate: 1 });
  });

  it("keeps a favourite flag the file does not know about", async () => {
    await prisma.userLibraryEntry.create({
      data: { userId: (await prisma.user.findUniqueOrThrow({ where: { email: "a@example.com" } })).id, titleId: towerId, status: "READING", isFavourite: true },
    });
    const content = mal(malItem({ title: "Tower of Ash", status: "Completed", read: 50 }));
    await send("commit", a, { format: "mal-xml", content, decisions: { "0": "replace" } });
    expect((await libraryOf("a@example.com"))[0]).toMatchObject({ status: "COMPLETED", isFavourite: true, lastReadChapterLabel: "50" });
  });
});

describe("limits", () => {
  it("refuses files with too many entries", async () => {
    const entries = Array.from({ length: 2001 }, (_, i) => ({ mainTitle: `T${i}`, status: "READING" }));
    const res = await send("preview", a, {
      format: "akashic-json",
      content: JSON.stringify({ format: "akashic-records-library", version: 1, entries }),
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("TOO_MANY_ROWS");
  });
});
