import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeApp, prisma, registerUser, resetDb } from "./helpers.js";

// Cross-cutting privacy checks: whatever one user does, another user's private data and any
// credential material must never appear in an API response.

const app = makeApp();
const SECRET_PASSWORD = "very-secret-passphrase-987";
let alice: Awaited<ReturnType<typeof registerUser>>;
let bob: Awaited<ReturnType<typeof registerUser>>;
let titleId: string;
const seen: string[] = [];

const get = (u: { cookie: string } | null, path: string) => {
  const r = request(app).get(path);
  return (u ? r.set("Cookie", u.cookie) : r).then((res) => {
    seen.push(`${path} ${res.status} ${JSON.stringify(res.body)}`);
    return res;
  });
};

beforeAll(async () => {
  await resetDb();
  await prisma.title.deleteMany();
  titleId = (await prisma.title.create({ data: { mainTitle: "Private Read" } })).id;
  alice = await registerUser(app, "alice-private@example.com", "Alice", SECRET_PASSWORD);
  bob = await registerUser(app, "bob-private@example.com", "Bob");
  await request(app)
    .post("/api/library")
    .set("Cookie", alice.cookie)
    .set("X-CSRF-Token", alice.csrf)
    .send({ titleId, status: "READING", progress: "Alice-only-chapter" });
  await request(app)
    .post("/api/title-suggestions")
    .set("Cookie", alice.cookie)
    .set("X-CSRF-Token", alice.csrf)
    .send({
      type: "MISSING_TITLE",
      suggestedData: { mainTitle: "Alice Suggestion" },
      reason: "alice-reason",
    });
});
afterAll(async () => {
  await resetDb();
  await prisma.title.deleteMany();
  await prisma.$disconnect();
});

describe("privacy", () => {
  it("defaults a new user's library to private", async () => {
    const user = await prisma.user.findUniqueOrThrow({
      where: { email: "alice-private@example.com" },
    });
    expect(user.libraryVisibility).toBe("PRIVATE");
  });

  it("never shows Alice's library, progress or suggestions to Bob or to anonymous visitors", async () => {
    const paths = [
      "/api/library",
      "/api/library/continue",
      `/api/library/${titleId}`,
      "/api/insights/stats",
      "/api/insights/recommendations",
      "/api/title-suggestions/mine",
      "/api/users/me",
      "/api/auth/me",
      "/api/titles",
      `/api/titles/${titleId}`,
      "/api/genres",
    ];
    for (const p of paths) {
      for (const who of [bob, null]) {
        const res = await get(who, p);
        const body = JSON.stringify(res.body);
        expect(body, `${p} as ${who ? "bob" : "anonymous"}`).not.toContain("Alice-only-chapter");
        expect(body, p).not.toContain("alice-private@example.com");
        expect(body, p).not.toContain("alice-reason");
      }
    }
  });

  it("never returns credentials, hashes or tokens from any response", async () => {
    for (const p of [
      "/api/users/me",
      "/api/auth/me",
      "/api/library",
      "/api/title-suggestions/mine",
    ]) {
      await get(alice, p);
    }
    const all = seen.join("\n");
    for (const forbidden of [
      "passwordHash",
      "password_hash",
      "$argon2",
      SECRET_PASSWORD,
      "tokenHash",
      "csrfTokenHash",
    ]) {
      expect(all, forbidden).not.toContain(forbidden);
    }
    // The raw session token is only ever in the cookie, never in a JSON body.
    const token = alice.cookie.split("=")[1]!;
    expect(all).not.toContain(token);
  });

  it("sets the session cookie as HttpOnly and SameSite", async () => {
    const res = await request(app)
      .post("/api/auth/login")
      .send({ email: "bob-private@example.com", password: "correct-horse-battery" });
    const cookie = (res.headers["set-cookie"] as unknown as string[]).find((c) =>
      c.startsWith("akashic_session="),
    )!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=(Lax|Strict)/i);
  });

  it("does not echo a different user's identity when asking for a missing entry", async () => {
    const mine = await get(alice, `/api/library/${titleId}`);
    const theirs = await get(bob, `/api/library/${titleId}`);
    expect(mine.status).toBe(200);
    expect(theirs.status).toBe(404);
    expect(theirs.body.error.message).toBe("Library entry not found");
  });
});
