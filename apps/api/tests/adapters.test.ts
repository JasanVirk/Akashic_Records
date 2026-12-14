import { describe, expect, it } from "vitest";
import type { ProviderHttpClient } from "../src/providers/http.js";
import { MalAdapter } from "../src/providers/mal.js";
import { MangaDexAdapter } from "../src/providers/mangadex.js";
import { MD_ID, malManga, mdList, mdSingle, mdStats } from "./fixtures.js";

function fakeHttp(routes: Array<[RegExp, unknown | Error]>) {
  const urls: string[] = [];
  const http = {
    getJson: async (url: string) => {
      urls.push(url);
      const hit = routes.find(([re]) => re.test(url));
      if (!hit) throw new Error(`unexpected url ${url}`);
      if (hit[1] instanceof Error) throw hit[1];
      return hit[1];
    },
  } as unknown as ProviderHttpClient;
  return { http, urls };
}

describe("MangaDexAdapter", () => {
  it("normalizes a title: classification, aliases, creators, cover ref, score", async () => {
    const { http } = fakeHttp([
      [/statistics\/manga/, mdStats],
      [/\/manga\/[0-9a-f-]{36}/, mdSingle],
    ]);
    const t = await new MangaDexAdapter(http).getTitle(MD_ID);
    expect(t).toMatchObject({
      provider: "MANGADEX",
      externalId: MD_ID,
      mainTitle: "Tower of Echoes",
      originLanguage: "ko",
      formatType: "WEBTOON", // Korean origin + "Long Strip" format tag
      publicationStatus: "ONGOING",
      genres: ["Action", "Fantasy"],
      themes: ["Revenge", "Time Loop"],
      coverReference: `mangadex:${MD_ID}/cover.jpg`,
      score: { value: 8.4 },
    });
    expect(t.score?.count).toBeUndefined();
    expect(t.altTitles).toContainEqual({ name: "메아리의 탑", language: "ko" });
    expect(t.creators).toEqual([
      { name: "Han Seo", role: "AUTHOR" },
      { name: "Min Ju", role: "ARTIST" },
    ]);
    expect(t.reportedChapterCount).toBeUndefined(); // never presented as an official count
  });

  it("still imports when statistics fail", async () => {
    const { http } = fakeHttp([
      [/statistics\/manga/, new Error("boom")],
      [/\/manga\/[0-9a-f-]{36}/, mdSingle],
    ]);
    const t = await new MangaDexAdapter(http).getTitle(MD_ID);
    expect(t.score).toBeUndefined();
  });

  it("builds a targeted Korean-origin search with includes and safe content ratings", async () => {
    const { http, urls } = fakeHttp([[/\/manga\?/, mdList]]);
    const res = await new MangaDexAdapter(http).searchTitles("tower", { limit: 5 });
    expect(res).toHaveLength(1);
    const q = decodeURIComponent(urls[0]!);
    expect(q).toContain("title=tower");
    expect(q).toContain("originalLanguage[]=ko");
    expect(q).toContain("includes[]=cover_art");
    expect(q).toContain("contentRating[]=safe");
    expect(q).not.toContain("pornographic");
    expect(q).toContain("limit=5");
  });

  it("rejects non-UUID ids before any request is made", async () => {
    const { http, urls } = fakeHttp([]);
    await expect(new MangaDexAdapter(http).getTitle("../../auth/login")).rejects.toThrow();
    expect(urls).toHaveLength(0);
  });

  it("rejects malformed provider responses", async () => {
    const { http } = fakeHttp([[/\/manga\//, { data: { nope: true } }]]);
    await expect(new MangaDexAdapter(http).getTitle(MD_ID)).rejects.toThrow();
  });
});

describe("MalAdapter", () => {
  it("normalizes MAL data and keeps its score separate and labelled", async () => {
    const { http, urls } = fakeHttp([[/\/manga\/777/, malManga]]);
    const t = await new MalAdapter(http).getTitle("777");
    expect(urls[0]).toContain("fields=");
    expect(t).toMatchObject({
      provider: "MYANIMELIST",
      externalId: "777",
      formatType: "MANHWA",
      publicationStatus: "ONGOING",
      genres: ["Action", "Fantasy"],
      themes: ["Isekai"],
      score: { value: 8.77, count: 4321 },
      reportedStatus: "currently_publishing",
    });
    expect(t.publicationStartDate?.toISOString()).toBe("2020-03-14T00:00:00.000Z");
    expect(t.publicationEndDate).toBeUndefined(); // partial date "2021-02" is not guessed
    expect(t.reportedChapterCount).toBeUndefined(); // 0 means unknown
    expect(t.creators).toEqual([{ name: "Seo Han", role: "AUTHOR" }]);
  });

  it("searches via q with a bounded limit", async () => {
    const { http, urls } = fakeHttp([[/\/manga\?/, { data: [{ node: malManga }] }]]);
    const res = await new MalAdapter(http).searchTitles("tower", { limit: 500 });
    expect(res).toHaveLength(1);
    expect(urls[0]).toContain("limit=20");
  });

  it("rejects non-numeric ids", async () => {
    const { http } = fakeHttp([]);
    await expect(new MalAdapter(http).getTitle("abc")).rejects.toThrow();
  });
});
