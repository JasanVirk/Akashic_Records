import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { handle } from "../src/handler.js";
import { chaptersFor, SCENARIOS, SERIES, type Scenario } from "../src/scenarios.js";

let server: Server;
let base: string;
beforeAll(async () => {
  server = createServer(handle);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

const page = async (path: string) => {
  const res = await fetch(base + path);
  return { status: res.status, headers: res.headers, html: await res.text() };
};
const chapterUrl = (scenario: Scenario, slug: string, series = "tower-of-ash") =>
  `/read/${series}/${slug}?scenario=${scenario}`;
const text = (html: string, role: string) =>
  new RegExp(`data-role="${role}">([^<]*)<`).exec(html)?.[1] ?? null;

describe("scenarios", () => {
  it("normal: whole numbers, URL and heading agree", async () => {
    const { html } = await page(chapterUrl("normal", "chapter-12"));
    expect(text(html, "series-title")).toBe("Tower of Ash");
    expect(text(html, "chapter-title")).toBe("Chapter 12");
    expect(html).toContain('data-chapter-key="chapter-12"');
  });

  it("decimal: has Chapter 12.5 with a decimal-safe URL", async () => {
    const slugs = chaptersFor("decimal").map((c) => c.slug);
    expect(slugs).toContain("chapter-12-5");
    expect(text((await page(chapterUrl("decimal", "chapter-12-5"))).html, "chapter-title")).toBe("Chapter 12.5");
  });

  it("special: has labels that are not numbers", async () => {
    for (const [slug, label] of [["prologue", "Prologue"], ["side-story-3", "Side Story 3"], ["extra", "Extra"]]) {
      expect(text((await page(chapterUrl("special", slug!))).html, "chapter-title")).toBe(label);
    }
  });

  it("unknown: no usable title or chapter metadata", async () => {
    const slug = chaptersFor("unknown")[0]!.slug;
    const { html } = await page(chapterUrl("unknown", slug));
    expect(html).not.toMatch(/data-role|data-series-key|data-chapter-key/);
    expect(html).not.toMatch(/Tower of Ash|Chapter \d/);
    expect(html).toContain("<h1>Reader</h1>");
  });

  it("ambiguous: the heading disagrees with the URL, and the series name is generic", async () => {
    const { html } = await page(chapterUrl("ambiguous", "chapter-12", "ash"));
    expect(text(html, "series-title")).toBe("Ash");
    expect(html).toContain('data-chapter-key="chapter-12"');
    expect(text(html, "chapter-title")).toBe("Chapter 13");
  });

  it("broken-layout: same URLs as normal, but the markup the adapter reads is gone", async () => {
    const { status, html } = await page(chapterUrl("broken-layout", "chapter-12"));
    expect(status).toBe(200);
    expect(html).not.toMatch(/data-role|data-series-key|data-chapter-key/);
    expect(html).toContain("Chapter 12"); // visible to a person, unreadable to the adapter
  });
});

describe("navigation", () => {
  it("offers previous, next, jump, back and open-again links that keep the scenario", async () => {
    const { html } = await page(chapterUrl("decimal", "chapter-12"));
    const slugs = chaptersFor("decimal").map((c) => c.slug);
    const i = slugs.indexOf("chapter-12");
    const targets = [slugs[i - 1], slugs[i + 1], slugs[i + 10], slugs[i - 5]];
    expect(targets).toContain("chapter-11-5");
    expect(targets).toContain("chapter-12-5");
    for (const target of targets) {
      expect(html).toContain(`/read/tower-of-ash/${target}?scenario=decimal`);
    }
    expect(html).toContain('href="/read/tower-of-ash/chapter-12?scenario=decimal">Open this page again');
  });

  it("the first chapter has no Previous link and the last has no Next link", async () => {
    const first = (await page(chapterUrl("normal", "chapter-1"))).html;
    const last = (await page(chapterUrl("normal", "chapter-60"))).html;
    expect(first).not.toContain(">Previous<");
    expect(last).not.toContain(">Next<");
  });

  it("home lists every scenario and series, and the series page lists chapters", async () => {
    const home = (await page("/")).html;
    for (const s of SCENARIOS) expect(home).toContain(`/?scenario=${s}`);
    for (const s of SERIES) expect(home).toContain(`/series/${s.slug}?scenario=normal`);
    const list = (await page("/series/tower-of-ash?scenario=special")).html;
    expect(list).toContain("Side Story 3");
  });
});

describe("content and safety rules", () => {
  it("no page of any scenario carries chapter content, images, scripts or frames", async () => {
    for (const scenario of SCENARIOS) {
      const slugs = chaptersFor(scenario).slice(0, 3).map((c) => c.slug);
      for (const slug of slugs) {
        const { html } = await page(chapterUrl(scenario, slug));
        expect(html, `${scenario}/${slug}`).toContain("There is no chapter content here.");
        expect(html).not.toMatch(/<(img|script|iframe|video|canvas|object|embed)\b/i);
        expect(html).not.toMatch(/\son[a-z]+\s*=/i);
      }
    }
  });

  it("sends a CSP without scripts, and does not cache or sniff", async () => {
    const { headers } = await page("/");
    expect(headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(headers.get("content-security-policy")).not.toMatch(/script-src/);
    expect(headers.get("cache-control")).toBe("no-store");
    expect(headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("rejects unknown scenarios, series, chapters, odd paths and non-GET methods", async () => {
    expect((await page("/?scenario=nope")).status).toBe(400);
    expect((await page("/series/unknown?scenario=normal")).status).toBe(404);
    expect((await page(chapterUrl("normal", "chapter-999"))).status).toBe(404);
    expect((await page(chapterUrl("normal", "chapter-12", "unknown-series"))).status).toBe(404);
    expect((await page("/read/tower-of-ash/..%2f..%2fetc")).status).toBe(404);
    expect((await page("/read/%3Cscript%3E/chapter-1")).status).toBe(404);
    expect((await fetch(base + "/", { method: "POST" })).status).toBe(405);
  });

  it("escapes anything echoed into a page", async () => {
    // The scenario is validated against a list, so nothing user-supplied reaches the HTML.
    const res = await page('/?scenario=<script>alert(1)</script>');
    expect(res.status).toBe(400);
    expect(res.html).not.toContain("<script>");
  });
});
