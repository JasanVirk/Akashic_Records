import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { HashingEmbedder, type Embedder } from "../src/storyFinder/embedder.js";
import { makeApp, prisma, registerUser, resetDb } from "./helpers.js";

const embedder = new HashingEmbedder();
const post = (a: ReturnType<typeof makeApp>, u?: { cookie: string; csrf: string }, csrf = true) => {
  const r = request(a).post("/api/admin/story-finder/reindex");
  if (!u) return r;
  const withCookie = r.set("Cookie", u.cookie);
  return csrf ? withCookie.set("X-CSRF-Token", u.csrf) : withCookie;
};

async function admin(app: ReturnType<typeof makeApp>) {
  const u = await registerUser(app, "admin@example.com", "Admin");
  await prisma.user.update({ where: { email: "admin@example.com" }, data: { role: "ADMIN" } });
  return u;
}

beforeEach(async () => {
  await resetDb();
  await prisma.title.deleteMany();
  await prisma.title.create({ data: { mainTitle: "A", synopsis: "A hero climbs a tower." } });
  await prisma.title.create({ data: { mainTitle: "B", synopsis: "A cafe owner falls in love." } });
  await prisma.title.create({ data: { mainTitle: "C" } }); // nothing to represent
});
afterAll(async () => {
  await resetDb();
  await prisma.title.deleteMany();
  await prisma.$disconnect();
});

describe("POST /api/admin/story-finder/reindex", () => {
  it("is closed to anonymous users, normal users and requests without a CSRF token", async () => {
    const app = makeApp({ storyFinder: { embedder } });
    expect((await post(app)).status).toBe(401);
    const user = await registerUser(app, "u@example.com");
    expect((await post(app, user)).status).toBe(403);
    const a = await admin(app);
    expect((await post(app, a, false)).status).toBe(403);
    expect(await prisma.title.count({ where: { storyRepresentation: { not: null } } })).toBe(0);
  });

  it("builds representations and embeddings, then reports nothing pending", async () => {
    const app = makeApp({ storyFinder: { embedder } });
    const res = await post(app, await admin(app));
    expect(res.status).toBe(200);
    expect(res.body.representations).toMatchObject({
      scanned: 3,
      changed: 2,
      withoutRepresentation: 1,
    });
    expect(res.body.embedded).toBe(2);
    expect(res.body.pendingEmbeddings).toBe(0);
    expect(res.body.note).toBeNull();
  });

  it("still updates representations and explains when embeddings are off", async () => {
    const app = makeApp();
    const res = await post(app, await admin(app));
    expect(res.status).toBe(200);
    expect(res.body.embedded).toBe(0);
    expect(res.body.pendingEmbeddings).toBeNull();
    expect(res.body.note).toMatch(/turned off/);
    expect(await prisma.title.count({ where: { storyRepresentation: { not: null } } })).toBe(2);
  });

  it("reports a model failure without failing the request", async () => {
    const broken: Embedder = {
      model: embedder.model,
      embed: async () => {
        throw new Error("model offline");
      },
    };
    const app = makeApp({ storyFinder: { embedder: broken } });
    const res = await post(app, await admin(app));
    expect(res.status).toBe(200);
    expect(res.body.note).toMatch(/could not run/);
    expect(res.body.pendingEmbeddings).toBe(2);
  });
});
