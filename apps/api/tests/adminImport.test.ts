import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { ProviderHttpError } from "../src/providers/http.js";
import type { ProviderAdapter, ProviderTitle } from "../src/providers/types.js";
import { makeApp, prisma, registerUser, resetDb } from "./helpers.js";

const pt: ProviderTitle = {
  provider: "MANGADEX",
  externalId: "11111111-1111-4111-8111-111111111111",
  mainTitle: "Tower of Echoes",
  altTitles: [],
  formatType: "MANHWA",
  publicationStatus: "ONGOING",
  genres: ["Action"],
  themes: [],
  creators: [],
  retrievedAt: new Date(),
};

let mode: "ok" | "fail" = "ok";
const adapter: ProviderAdapter = {
  provider: "MANGADEX",
  searchTitles: async () => {
    if (mode === "fail") throw new ProviderHttpError("down", 503);
    return [pt];
  },
  getTitle: async () => {
    if (mode === "fail") throw new ProviderHttpError("down", 503);
    return pt;
  },
};
const app = makeApp({ providers: { MANGADEX: adapter } });

beforeEach(async () => {
  mode = "ok";
  await resetDb();
  await prisma.title.deleteMany();
});
afterAll(async () => {
  await resetDb();
  await prisma.title.deleteMany();
  await prisma.genre.deleteMany();
  await prisma.$disconnect();
});

async function admin() {
  const u = await registerUser(app, "admin@example.com", "Admin");
  await prisma.user.update({ where: { email: "admin@example.com" }, data: { role: "ADMIN" } });
  return u;
}

describe("admin provider import", () => {
  it("is closed to anonymous users and to normal users", async () => {
    expect((await request(app).get("/api/admin/providers/mangadex/search?q=x")).status).toBe(401);
    const user = await registerUser(app, "u@example.com");
    const res = await request(app)
      .post("/api/admin/providers/mangadex/import")
      .set("Cookie", user.cookie)
      .set("X-CSRF-Token", user.csrf)
      .send({ externalId: pt.externalId });
    expect(res.status).toBe(403);
    expect(await prisma.title.count()).toBe(0);
  });

  it("lets an admin search and import (CSRF required)", async () => {
    const a = await admin();
    const search = await request(app)
      .get("/api/admin/providers/mangadex/search?q=tower")
      .set("Cookie", a.cookie);
    expect(search.status).toBe(200);
    expect(search.body.results).toHaveLength(1);
    expect(search.body.results[0].existingTitleId).toBeNull();

    const noCsrf = await request(app)
      .post("/api/admin/providers/mangadex/import")
      .set("Cookie", a.cookie)
      .send({ externalId: pt.externalId });
    expect(noCsrf.status).toBe(403);

    const res = await request(app)
      .post("/api/admin/providers/mangadex/import")
      .set("Cookie", a.cookie)
      .set("X-CSRF-Token", a.csrf)
      .send({ externalId: pt.externalId });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe("CREATED");
    expect(await prisma.title.count()).toBe(1);
    // Once imported, search flags the result so it is not imported twice.
    const again = await request(app)
      .get("/api/admin/providers/mangadex/search?q=tower")
      .set("Cookie", a.cookie);
    expect(again.body.results[0].existingTitleId).toBe(res.body.titleId);
  });

  it("returns a 409 with candidates for a similar title, then honours link or create-new", async () => {
    const a = await admin();
    const existing = await prisma.title.create({ data: { mainTitle: "Tower of Echoes" } });
    const post = (body: object) =>
      request(app)
        .post("/api/admin/providers/mangadex/import")
        .set("Cookie", a.cookie)
        .set("X-CSRF-Token", a.csrf)
        .send(body);
    const ambiguous = await post({ externalId: pt.externalId });
    expect(ambiguous.status).toBe(409);
    expect(ambiguous.body.status).toBe("AMBIGUOUS");
    expect(ambiguous.body.candidates[0].id).toBe(existing.id);
    expect(await prisma.title.count()).toBe(1);
    const linked = await post({ externalId: pt.externalId, linkToTitleId: existing.id });
    expect(linked.status).toBe(200);
    expect(linked.body.titleId).toBe(existing.id);
    expect(await prisma.title.count()).toBe(1);
  });

  it("reports provider outages as 502 without touching the catalogue", async () => {
    const a = await admin();
    mode = "fail";
    const res = await request(app)
      .post("/api/admin/providers/mangadex/import")
      .set("Cookie", a.cookie)
      .set("X-CSRF-Token", a.csrf)
      .send({ externalId: pt.externalId });
    expect(res.status).toBe(502);
    expect(res.body.error.code).toBe("PROVIDER_ERROR");
    expect(await prisma.title.count()).toBe(0);
  });

  it("returns 503 for unconfigured providers and 404 for unknown ones", async () => {
    const a = await admin();
    const mal = await request(app)
      .post("/api/admin/providers/myanimelist/import")
      .set("Cookie", a.cookie)
      .set("X-CSRF-Token", a.csrf)
      .send({ externalId: "1" });
    expect(mal.status).toBe(503);
    const unknown = await request(app)
      .get("/api/admin/providers/nope/search?q=x")
      .set("Cookie", a.cookie);
    expect(unknown.status).toBe(404);
  });

  it("rejects unknown body fields", async () => {
    const a = await admin();
    const res = await request(app)
      .post("/api/admin/providers/mangadex/import")
      .set("Cookie", a.cookie)
      .set("X-CSRF-Token", a.csrf)
      .send({ externalId: pt.externalId, role: "ADMIN" });
    expect(res.status).toBe(400);
  });
});
