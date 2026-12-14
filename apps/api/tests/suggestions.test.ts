import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { makeApp, prisma, registerUser, resetDb } from "./helpers.js";

const app = makeApp();
type U = Awaited<ReturnType<typeof registerUser>>;
let alice: U;
let bob: U;
let admin: U;
let titleId: string;

const call = (u: U, m: "get" | "post" | "patch", p: string, b?: object) => {
  const r = request(app)[m](p).set("Cookie", u.cookie);
  return m === "get" ? r : r.set("X-CSRF-Token", u.csrf).send(b ?? {});
};
const missing = {
  type: "MISSING_TITLE",
  suggestedData: { mainTitle: "Brand New Story", formatType: "MANHWA" },
};
const fix = (value: string, field = "synopsis") => ({
  type: "METADATA_CORRECTION",
  titleId,
  suggestedData: { field, value },
  reason: "Typo",
});

beforeEach(async () => {
  await resetDb();
  await prisma.title.deleteMany();
  titleId = (await prisma.title.create({ data: { mainTitle: "Existing", synopsis: "Old text" } }))
    .id;
  alice = await registerUser(app, "alice@example.com", "Alice");
  bob = await registerUser(app, "bob@example.com", "Bob");
  admin = await registerUser(app, "admin@example.com", "Admin");
  await prisma.user.update({ where: { email: "admin@example.com" }, data: { role: "ADMIN" } });
});
afterAll(async () => {
  await resetDb();
  await prisma.title.deleteMany();
  await prisma.$disconnect();
});

describe("submitting", () => {
  it("requires login and CSRF", async () => {
    expect((await request(app).post("/api/title-suggestions").send(missing)).status).toBe(401);
    const noCsrf = await request(app)
      .post("/api/title-suggestions")
      .set("Cookie", alice.cookie)
      .send(missing);
    expect(noCsrf.status).toBe(403);
  });

  it("accepts a missing-title and a correction suggestion, owned by the session user", async () => {
    const a = await call(alice, "post", "/api/title-suggestions", missing);
    expect(a.status).toBe(201);
    expect(a.body.suggestion).toMatchObject({
      type: "MISSING_TITLE",
      reviewStatus: "PENDING",
      titleId: null,
    });
    const b = await call(alice, "post", "/api/title-suggestions", fix("New text"));
    expect(b.status).toBe(201);
    const rows = await prisma.titleSuggestion.findMany();
    expect(rows.every((r) => r.submittedByUserId === alice.res.body.user.id)).toBe(true);
  });

  it("does not change the catalogue", async () => {
    await call(alice, "post", "/api/title-suggestions", fix("Hostile rewrite"));
    await call(alice, "post", "/api/title-suggestions", missing);
    expect((await prisma.title.findUniqueOrThrow({ where: { id: titleId } })).synopsis).toBe(
      "Old text",
    );
    expect(await prisma.title.count()).toBe(1);
  });

  it("validates input strictly", async () => {
    const bad = [
      { ...missing, submittedByUserId: "x" },
      { type: "MISSING_TITLE", suggestedData: { mainTitle: "" } },
      { type: "MISSING_TITLE", suggestedData: { mainTitle: "A", formatType: "UNKNOWN" } },
      { type: "MISSING_TITLE", suggestedData: { mainTitle: "A", extra: 1 } },
      { type: "METADATA_CORRECTION", suggestedData: { field: "synopsis", value: "x" } },
      fix("x", "coverReference"),
      fix("NOT_A_STATUS", "publicationStatus"),
      { ...fix("x"), titleId: "not-a-uuid" },
    ];
    for (const b of bad)
      expect((await call(alice, "post", "/api/title-suggestions", b)).status).toBe(400);
    expect(
      (
        await call(alice, "post", "/api/title-suggestions", {
          ...fix("x"),
          titleId: "44444444-4444-4444-8444-444444444444",
        })
      ).status,
    ).toBe(404);
  });

  it("caps pending suggestions per user", async () => {
    for (let i = 0; i < 10; i++) {
      expect((await call(alice, "post", "/api/title-suggestions", fix(`v${i}`))).status).toBe(201);
    }
    expect((await call(alice, "post", "/api/title-suggestions", fix("one more"))).status).toBe(429);
    expect((await call(bob, "post", "/api/title-suggestions", fix("fine"))).status).toBe(201);
  });

  it("shows users only their own suggestions", async () => {
    await call(alice, "post", "/api/title-suggestions", missing);
    expect((await call(alice, "get", "/api/title-suggestions/mine")).body.results).toHaveLength(1);
    expect((await call(bob, "get", "/api/title-suggestions/mine")).body.results).toHaveLength(0);
  });
});

describe("admin access", () => {
  it("blocks anonymous and normal users from every admin route", async () => {
    const s = (await call(alice, "post", "/api/title-suggestions", fix("x"))).body.suggestion;
    expect((await request(app).get("/api/admin/title-suggestions")).status).toBe(401);
    expect((await call(alice, "get", "/api/admin/title-suggestions")).status).toBe(403);
    expect(
      (await call(alice, "patch", `/api/admin/title-suggestions/${s.id}`, { decision: "APPROVE" }))
        .status,
    ).toBe(403);
    expect(
      (await prisma.titleSuggestion.findUniqueOrThrow({ where: { id: s.id } })).reviewStatus,
    ).toBe("PENDING");
  });

  it("lists pending suggestions with the submitter's display name but not their email", async () => {
    await call(alice, "post", "/api/title-suggestions", fix("x"));
    const res = await call(admin, "get", "/api/admin/title-suggestions");
    expect(res.status).toBe(200);
    expect(res.body.results[0].submittedBy.displayName).toBe("Alice");
    expect(JSON.stringify(res.body)).not.toContain("alice@example.com");
    expect(
      (await call(admin, "get", "/api/admin/title-suggestions?status=APPROVED")).body.results,
    ).toEqual([]);
  });
});

describe("moderation", () => {
  it("approving a correction applies it and marks the field manually verified", async () => {
    const s = (await call(alice, "post", "/api/title-suggestions", fix("Fixed text"))).body
      .suggestion;
    const res = await call(admin, "patch", `/api/admin/title-suggestions/${s.id}`, {
      decision: "APPROVE",
      decisionReason: "Confirmed",
    });
    expect(res.status).toBe(200);
    expect(res.body.suggestion).toMatchObject({
      reviewStatus: "APPROVED",
      decisionReason: "Confirmed",
    });
    expect((await prisma.title.findUniqueOrThrow({ where: { id: titleId } })).synopsis).toBe(
      "Fixed text",
    );
    const state = await prisma.titleFieldState.findUniqueOrThrow({
      where: { titleId_fieldName: { titleId, fieldName: "synopsis" } },
    });
    expect(state).toMatchObject({
      status: "MANUALLY_VERIFIED",
      verifiedByUserId: admin.res.body.user.id,
    });
    const row = await prisma.titleSuggestion.findUniqueOrThrow({ where: { id: s.id } });
    expect(row.reviewedByUserId).toBe(admin.res.body.user.id);
    expect(row.reviewedAt).not.toBeNull();
  });

  it("lets an admin correct the data before applying, keeping the original for the record", async () => {
    const s = (await call(alice, "post", "/api/title-suggestions", fix("Sloppy text"))).body
      .suggestion;
    const res = await call(admin, "patch", `/api/admin/title-suggestions/${s.id}`, {
      decision: "APPROVE",
      correctedData: { field: "synopsis", value: "Clean text" },
    });
    expect(res.status).toBe(200);
    expect((await prisma.title.findUniqueOrThrow({ where: { id: titleId } })).synopsis).toBe(
      "Clean text",
    );
    expect(res.body.suggestion.suggestedData).toMatchObject({
      submitted: { value: "Sloppy text" },
      adminApplied: { value: "Clean text" },
    });
    const bad = (await call(alice, "post", "/api/title-suggestions", fix("x"))).body.suggestion;
    const invalid = await call(admin, "patch", `/api/admin/title-suggestions/${bad.id}`, {
      decision: "APPROVE",
      correctedData: { field: "coverReference", value: "x" },
    });
    expect(invalid.status).toBe(400);
    expect(
      (await prisma.titleSuggestion.findUniqueOrThrow({ where: { id: bad.id } })).reviewStatus,
    ).toBe("PENDING");
  });

  it("rejecting changes nothing in the catalogue", async () => {
    const s = (await call(alice, "post", "/api/title-suggestions", fix("Nope"))).body.suggestion;
    const res = await call(admin, "patch", `/api/admin/title-suggestions/${s.id}`, {
      decision: "REJECT",
      decisionReason: "Not accurate",
    });
    expect(res.body.suggestion.reviewStatus).toBe("REJECTED");
    expect((await prisma.title.findUniqueOrThrow({ where: { id: titleId } })).synopsis).toBe(
      "Old text",
    );
    expect(await prisma.titleFieldState.count()).toBe(0);
    const mine = (await call(alice, "get", "/api/title-suggestions/mine")).body.results[0];
    expect(mine).toMatchObject({ reviewStatus: "REJECTED", decisionReason: "Not accurate" });
  });

  it("approving a missing title creates it, verified, and links the suggestion", async () => {
    const s = (
      await call(alice, "post", "/api/title-suggestions", {
        type: "MISSING_TITLE",
        suggestedData: {
          mainTitle: "Brand New Story",
          alternativeTitles: ["BNS", "Brand New Story"],
          formatType: "MANHWA",
        },
      })
    ).body.suggestion;
    const res = await call(admin, "patch", `/api/admin/title-suggestions/${s.id}`, {
      decision: "APPROVE",
    });
    expect(res.status).toBe(200);
    const created = await prisma.title.findFirstOrThrow({
      where: { mainTitle: "Brand New Story" },
      include: { alternativeTitles: true },
    });
    expect(created.formatType).toBe("MANHWA");
    expect(created.alternativeTitles.map((a) => a.name)).toEqual(["BNS"]);
    expect(res.body.suggestion.titleId).toBe(created.id);
    const states = await prisma.titleFieldState.findMany({ where: { titleId: created.id } });
    expect(states.map((x) => x.fieldName).sort()).toEqual(["formatType", "mainTitle"]);
    expect(states.every((x) => x.status === "MANUALLY_VERIFIED")).toBe(true);
  });

  it("blocks a duplicate missing title unless the admin confirms, and rolls back cleanly", async () => {
    const s = (
      await call(alice, "post", "/api/title-suggestions", {
        type: "MISSING_TITLE",
        suggestedData: { mainTitle: "existing" },
      })
    ).body.suggestion;
    const dup = await call(admin, "patch", `/api/admin/title-suggestions/${s.id}`, {
      decision: "APPROVE",
    });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe("DUPLICATE_TITLE");
    expect(dup.body.error.details[0].id).toBe(titleId);
    expect(
      (await prisma.titleSuggestion.findUniqueOrThrow({ where: { id: s.id } })).reviewStatus,
    ).toBe("PENDING");
    expect(await prisma.title.count()).toBe(1);
    const ok = await call(admin, "patch", `/api/admin/title-suggestions/${s.id}`, {
      decision: "APPROVE",
      createNew: true,
    });
    expect(ok.status).toBe(200);
    expect(await prisma.title.count()).toBe(2);
  });

  it("allows each suggestion to be reviewed only once", async () => {
    const s = (await call(alice, "post", "/api/title-suggestions", fix("Once"))).body.suggestion;
    expect(
      (await call(admin, "patch", `/api/admin/title-suggestions/${s.id}`, { decision: "REJECT" }))
        .status,
    ).toBe(200);
    expect(
      (await call(admin, "patch", `/api/admin/title-suggestions/${s.id}`, { decision: "APPROVE" }))
        .status,
    ).toBe(409);
    expect((await prisma.title.findUniqueOrThrow({ where: { id: titleId } })).synopsis).toBe(
      "Old text",
    );
  });

  it("rejects corrected data on a rejection and unknown ids", async () => {
    const s = (await call(alice, "post", "/api/title-suggestions", fix("x"))).body.suggestion;
    const r = await call(admin, "patch", `/api/admin/title-suggestions/${s.id}`, {
      decision: "REJECT",
      correctedData: { field: "synopsis", value: "y" },
    });
    expect(r.status).toBe(400);
    expect(
      (
        await call(admin, "patch", "/api/admin/title-suggestions/not-a-uuid", {
          decision: "REJECT",
        })
      ).status,
    ).toBe(404);
    expect(
      (await call(admin, "patch", `/api/admin/title-suggestions/${s.id}`, { decision: "MAYBE" }))
        .status,
    ).toBe(400);
  });

  it("a later provider sync cannot overwrite an applied correction", async () => {
    const s = (await call(alice, "post", "/api/title-suggestions", fix("Verified text"))).body
      .suggestion;
    await call(admin, "patch", `/api/admin/title-suggestions/${s.id}`, { decision: "APPROVE" });
    const { importProviderTitle } = await import("../src/catalogue/ingest.js");
    await prisma.externalTitleMapping.create({
      data: { titleId, provider: "MANGADEX", externalId: "55555555-5555-4555-8555-555555555555" },
    });
    await importProviderTitle(prisma, {
      provider: "MANGADEX",
      externalId: "55555555-5555-4555-8555-555555555555",
      mainTitle: "Existing",
      synopsis: "Provider text",
      altTitles: [],
      formatType: "MANHWA",
      publicationStatus: "ONGOING",
      genres: [],
      themes: [],
      creators: [],
      retrievedAt: new Date(),
    });
    const t = await prisma.title.findUniqueOrThrow({ where: { id: titleId } });
    expect(t.synopsis).toBe("Verified text");
    const state = await prisma.titleFieldState.findUniqueOrThrow({
      where: { titleId_fieldName: { titleId, fieldName: "synopsis" } },
    });
    expect(state.conflictValue).toBe("Provider text");
  });
});
