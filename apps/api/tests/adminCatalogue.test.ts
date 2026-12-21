import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { makeApp, prisma, registerUser, resetDb } from "./helpers.js";

const app = makeApp();
type U = { cookie: string; csrf: string };
let admin: U;
let user: U;
let id: string;

const get = (path: string, u?: U) => {
  const r = request(app).get(`/api/admin/catalogue${path}`);
  return u ? r.set("Cookie", u.cookie) : r;
};
const write = (method: "patch" | "post", path: string, u: U, body: object, csrf = true) => {
  const r = request(app)[method](`/api/admin/catalogue${path}`).set("Cookie", u.cookie);
  return (csrf ? r.set("X-CSRF-Token", u.csrf) : r).send(body);
};

beforeEach(async () => {
  await resetDb();
  await prisma.title.deleteMany();
  admin = (await registerUser(app, "admin@example.com", "Admin")) as U;
  await prisma.user.update({ where: { email: "admin@example.com" }, data: { role: "ADMIN" } });
  user = (await registerUser(app, "user@example.com", "User")) as U;
  const t = await prisma.title.create({
    data: {
      mainTitle: "Tower of Ash",
      synopsis: "Original text.",
      alternativeTitles: { create: [{ name: "Ash Tower" }] },
      mappings: { create: [{ provider: "MANGADEX", externalId: "m1", externalUrl: "https://x/1" }] },
    },
  });
  id = t.id;
  await prisma.title.create({ data: { mainTitle: "Cafe Moonlight" } });
});
afterAll(async () => {
  await resetDb();
  await prisma.title.deleteMany();
  await prisma.$disconnect();
});

describe("admin catalogue access", () => {
  it("is closed to anonymous users and normal users, and writes need CSRF", async () => {
    expect((await get("")).status).toBe(401);
    expect((await get("", user)).status).toBe(403);
    expect((await write("patch", `/${id}`, user, { field: "synopsis", value: "x" })).status).toBe(403);
    expect((await write("patch", `/${id}`, admin, { field: "synopsis", value: "x" }, false)).status).toBe(403);
    expect((await prisma.title.findUniqueOrThrow({ where: { id } })).synopsis).toBe("Original text.");
  });
});

describe("listing", () => {
  it("searches main and alternative titles and reports sources and conflicts", async () => {
    const byAlias = await get("?q=ash%20tower", admin);
    expect(byAlias.body.total).toBe(1);
    expect(byAlias.body.results[0]).toMatchObject({ mainTitle: "Tower of Ash", sources: ["MANGADEX"], openConflicts: 0 });
    expect((await get("", admin)).body.total).toBe(2);
    expect((await get("?conflicts=true", admin)).body.total).toBe(0);
  });
});

describe("editing", () => {
  it("applies a correction and marks the field manually verified", async () => {
    const res = await write("patch", `/${id}`, admin, { field: "synopsis", value: "A better synopsis." });
    expect(res.status).toBe(200);
    const syn = res.body.fields.find((f: { field: string }) => f.field === "synopsis");
    expect(syn).toMatchObject({ value: "A better synopsis.", status: "MANUALLY_VERIFIED" });
    expect((await prisma.title.findUniqueOrThrow({ where: { id } })).synopsis).toBe("A better synopsis.");
  });

  it("rejects unknown fields, empty values and unknown titles", async () => {
    expect((await write("patch", `/${id}`, admin, { field: "coverReference", value: "x" })).status).toBe(400);
    expect((await write("patch", `/${id}`, admin, { field: "mainTitle", value: "  " })).status).toBe(400);
    expect((await write("patch", `/${id}`, admin, { field: "mainTitle", value: "A", extra: 1 })).status).toBe(400);
    expect((await write("patch", "/d0000000-0000-4000-8000-000000000000", admin, { field: "mainTitle", value: "A" })).status).toBe(404);
  });
});

describe("conflicts", () => {
  async function conflict() {
    await write("patch", `/${id}`, admin, { field: "synopsis", value: "Admin text." });
    await prisma.titleFieldState.update({
      where: { titleId_fieldName: { titleId: id, fieldName: "synopsis" } },
      data: { conflictValue: "Provider text.", conflictProvider: "MANGADEX", conflictAt: new Date() },
    });
  }

  it("lists a conflict, and keeping the verified value clears it", async () => {
    await conflict();
    expect((await get("?conflicts=true", admin)).body.total).toBe(1);
    const detail = await get(`/${id}`, admin);
    expect(detail.body.fields.find((f: { field: string }) => f.field === "synopsis").conflict).toMatchObject({ value: "Provider text.", provider: "MANGADEX" });
    const res = await write("post", `/${id}/resolve-conflict`, admin, { field: "synopsis", resolution: "keep" });
    expect(res.status).toBe(200);
    expect((await prisma.title.findUniqueOrThrow({ where: { id } })).synopsis).toBe("Admin text.");
    expect((await get("?conflicts=true", admin)).body.total).toBe(0);
  });

  it("accepting the provider value applies it", async () => {
    await conflict();
    const res = await write("post", `/${id}/resolve-conflict`, admin, { field: "synopsis", resolution: "accept" });
    expect(res.status).toBe(200);
    expect((await prisma.title.findUniqueOrThrow({ where: { id } })).synopsis).toBe("Provider text.");
    expect(res.body.fields.find((f: { field: string }) => f.field === "synopsis")).toMatchObject({ status: "CURRENT", conflict: null });
  });

  it("returns 404 when there is no conflict", async () => {
    const res = await write("post", `/${id}/resolve-conflict`, admin, { field: "synopsis", resolution: "keep" });
    expect(res.status).toBe(404);
  });
});
