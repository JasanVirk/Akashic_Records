import request from "supertest";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildCoverUrl, parseCoverRef } from "../src/routes/covers.js";
import { makeApp, prisma } from "./helpers.js";

const MD_ID = "22222222-2222-4222-8222-222222222222";
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);

const fetchMock = vi.fn<typeof fetch>();
const app = makeApp({ covers: { fetchImpl: fetchMock, timeoutMs: 50, maxBytes: 1024 } });

function imageResponse(body: Uint8Array = PNG, headers: Record<string, string> = {}) {
  return new Response(body, { status: 200, headers: { "content-type": "image/png", ...headers } });
}

async function makeTitle(coverReference: string | null, mappingId: string | null = MD_ID) {
  return prisma.title.create({
    data: {
      mainTitle: "Cover Test",
      coverReference,
      ...(mappingId
        ? { mappings: { create: { provider: "MANGADEX", externalId: mappingId } } }
        : {}),
    },
  });
}

beforeEach(async () => {
  fetchMock.mockReset();
  await prisma.title.deleteMany();
});
afterAll(async () => {
  await prisma.title.deleteMany();
  await prisma.$disconnect();
});

describe("cover reference validation", () => {
  it("builds only uploads.mangadex.org /covers/ URLs with the requested size", () => {
    const url = buildCoverUrl(MD_ID, "cover.jpg", 512);
    expect(url.href).toBe(`https://uploads.mangadex.org/covers/${MD_ID}/cover.jpg.512.jpg`);
  });

  it.each([
    "https://evil.example/x.jpg",
    `mangadex:not-a-uuid/cover.jpg`,
    `mangadex:${MD_ID}/../../etc/passwd`,
    `mangadex:${MD_ID}/a/b.jpg`,
    `mangadex:${MD_ID}/cover.svg`,
    `mangadex:${MD_ID}/..jpg`,
    `mangadex:${MD_ID}/c%2f.jpg`,
    `mangadex:${MD_ID}@evil.example/c.jpg`,
  ])("rejects hostile reference %s", (ref) => {
    expect(() => parseCoverRef(ref)).toThrow();
  });

  it("buildCoverUrl rejects bad inputs even when called directly", () => {
    expect(() => buildCoverUrl("evil.example/x", "c.jpg", 256)).toThrow();
    expect(() => buildCoverUrl(MD_ID, "../c.jpg", 256)).toThrow();
  });
});

describe("GET /api/covers/:titleId", () => {
  it("streams a valid cover from the allowed upstream", async () => {
    const t = await makeTitle(`mangadex:${MD_ID}/cover.jpg`);
    fetchMock.mockResolvedValue(imageResponse());
    const res = await request(app).get(`/api/covers/${t.id}?size=512`).buffer().parse(binary);
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("image/png");
    expect(res.headers["x-cover-fallback"]).toBeUndefined();
    expect(Buffer.compare(res.body as Buffer, PNG)).toBe(0);
    const called = fetchMock.mock.calls[0]![0] as URL;
    expect(called.href).toBe(`https://uploads.mangadex.org/covers/${MD_ID}/cover.jpg.512.jpg`);
    expect(fetchMock.mock.calls[0]![1]?.redirect).toBe("manual");
  });

  it("defaults to the 256px thumbnail", async () => {
    const t = await makeTitle(`mangadex:${MD_ID}/cover.jpg`);
    fetchMock.mockResolvedValue(imageResponse());
    await request(app).get(`/api/covers/${t.id}`);
    expect((fetchMock.mock.calls[0]![0] as URL).href).toContain(".256.jpg");
  });

  it("rejects invalid title ids and sizes without any upstream call", async () => {
    const t = await makeTitle(`mangadex:${MD_ID}/cover.jpg`);
    expect((await request(app).get("/api/covers/not-a-uuid")).status).toBe(400);
    expect((await request(app).get(`/api/covers/${t.id}?size=1024`)).status).toBe(400);
    expect((await request(app).get(`/api/covers/${t.id}?url=https://evil.example/x`)).status).toBe(
      200,
    ); // unknown params are ignored; they can never reach the URL builder
    expect(
      fetchMock.mock.calls.every((c) => (c[0] as URL).hostname === "uploads.mangadex.org"),
    ).toBe(true);
  });

  it("never fetches for a disallowed host or tampered reference", async () => {
    const bad = await makeTitle("https://evil.example/x.jpg", null);
    const traversal = await makeTitle(`mangadex:${MD_ID}/../../x.jpg`);
    for (const t of [bad, traversal]) {
      const res = await request(app).get(`/api/covers/${t.id}`);
      expect(res.status).toBe(200);
      expect(res.headers["content-type"]).toContain("image/svg+xml");
      expect(res.headers["x-cover-fallback"]).toBe("invalid-ref");
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses a reference that does not match the title's stored MangaDex id", async () => {
    const t = await makeTitle(
      `mangadex:${MD_ID}/cover.jpg`,
      "33333333-3333-4333-8333-333333333333",
    );
    const res = await request(app).get(`/api/covers/${t.id}`);
    expect(res.headers["x-cover-fallback"]).toBe("invalid-ref");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("serves the placeholder for unknown titles and titles without a cover", async () => {
    const none = await makeTitle(null);
    for (const id of [none.id, "44444444-4444-4444-8444-444444444444"]) {
      const res = await request(app).get(`/api/covers/${id}`);
      expect(res.status).toBe(200);
      expect(res.headers["content-type"]).toContain("image/svg+xml");
      expect(res.headers["x-cover-fallback"]).toBe("no-cover");
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("serves the placeholder when the image is missing upstream", async () => {
    const t = await makeTitle(`mangadex:${MD_ID}/cover.jpg`);
    fetchMock.mockResolvedValue(new Response("nope", { status: 404 }));
    const res = await request(app).get(`/api/covers/${t.id}`);
    expect(res.headers["x-cover-fallback"]).toBe("missing");
    expect(res.headers["content-type"]).toContain("image/svg+xml");
  });

  it("serves the placeholder on upstream errors, redirects, non-image bodies and network failure", async () => {
    const t = await makeTitle(`mangadex:${MD_ID}/cover.jpg`);
    const cases: Array<() => Promise<Response>> = [
      async () => new Response("err", { status: 503 }),
      async () =>
        new Response("x", { status: 302, headers: { location: "https://evil.example/x" } }),
      async () => new Response("<html>", { status: 200, headers: { "content-type": "text/html" } }),
      async () => {
        throw new Error("ECONNRESET");
      },
    ];
    for (const c of cases) {
      fetchMock.mockImplementationOnce(c);
      const res = await request(app).get(`/api/covers/${t.id}`);
      expect(res.status).toBe(200);
      expect(res.headers["x-cover-fallback"]).toBe("upstream-error");
    }
  });

  it("times out a hung upstream and serves the placeholder", async () => {
    const t = await makeTitle(`mangadex:${MD_ID}/cover.jpg`);
    fetchMock.mockImplementation(
      (_u, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          );
        }),
    );
    const res = await request(app).get(`/api/covers/${t.id}`);
    expect(res.headers["x-cover-fallback"]).toBe("timeout");
  });

  it("rejects oversized responses (declared and undeclared) with the placeholder", async () => {
    const t = await makeTitle(`mangadex:${MD_ID}/cover.jpg`);
    const big = new Uint8Array(4096);
    fetchMock.mockResolvedValueOnce(imageResponse(big, { "content-length": "4096" }));
    const declared = await request(app).get(`/api/covers/${t.id}`);
    expect(declared.headers["x-cover-fallback"]).toBe("too-large");
    // No Content-Length (chunked): the byte cap is enforced while reading.
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new Uint8Array(700));
        c.enqueue(new Uint8Array(700));
        c.close();
      },
    });
    fetchMock.mockResolvedValueOnce(
      new Response(stream, { status: 200, headers: { "content-type": "image/jpeg" } }),
    );
    const undeclared = await request(app).get(`/api/covers/${t.id}`);
    expect(undeclared.headers["x-cover-fallback"]).toBe("too-large");
  });

  it("never sets a cacheable header on cover responses", async () => {
    const t = await makeTitle(`mangadex:${MD_ID}/cover.jpg`);
    fetchMock.mockResolvedValue(imageResponse());
    const res = await request(app).get(`/api/covers/${t.id}`);
    expect(res.headers["cache-control"]).toBe("no-store");
  });
});

function binary(res: request.Response, cb: (err: Error | null, body: Buffer) => void) {
  const chunks: Buffer[] = [];
  res.on("data", (c: Buffer) => chunks.push(c));
  res.on("end", () => cb(null, Buffer.concat(chunks)));
}

describe("upstream concurrency limit", () => {
  it("never runs more than maxConcurrent upstream fetches at once, and still serves every cover", async () => {
    let active = 0;
    let peak = 0;
    const slow = vi.fn<typeof fetch>(async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 15));
      active--;
      return imageResponse();
    });
    const limited = makeApp({ covers: { fetchImpl: slow, timeoutMs: 1000, maxConcurrent: 2 } });
    const created = [];
    for (let i = 0; i < 8; i++) {
      const id = `00000000-0000-4000-8000-00000000000${i}`;
      created.push(await makeTitle(`mangadex:${id}/cover.jpg`, id));
    }
    const responses = await Promise.all(
      created.map((t) => request(limited).get(`/api/covers/${t.id}`).buffer().parse(binary)),
    );
    expect(responses.every((r) => r.status === 200 && !r.headers["x-cover-fallback"])).toBe(true);
    expect(slow).toHaveBeenCalledTimes(8);
    expect(peak).toBeLessThanOrEqual(2);
  });
});
