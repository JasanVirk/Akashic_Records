import { describe, expect, it } from "vitest";
import type { ProviderHttpClient } from "../src/providers/http.js";
import { MalAdapter } from "../src/providers/mal.js";
import { MangaDexAdapter } from "../src/providers/mangadex.js";
import { MD_ID, malManga, mdList, mdManga, mdSingle, mdStats } from "./fixtures.js";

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

describe("MangaDexAdapter title choice", () => {
  const base = (title: object, altTitles: object[]) => ({
    result: "ok",
    data: { ...mdManga, attributes: { ...mdManga.attributes, title, altTitles } },
  });
  const get = async (body: unknown) => {
    const { http } = fakeHttp([
      [/statistics\/manga/, mdStats],
      [/\/manga\/[0-9a-f-]{36}/, body],
    ]);
    return new MangaDexAdapter(http).getTitle(MD_ID);
  };

  it("prefers an English alias over a romanized main title and keeps the romanized name as an alias", async () => {
    const t = await get(
      base({ "ko-ro": "Na Honjaman Level-Up" }, [
        { en: "Solo Leveling" },
        { ja: "俺だけレベルアップな件" },
      ]),
    );
    expect(t.mainTitle).toBe("Solo Leveling");
    expect(t.altTitles.map((a) => a.name)).toEqual(
      expect.arrayContaining(["Na Honjaman Level-Up", "俺だけレベルアップな件"]),
    );
    expect(t.altTitles.map((a) => a.name)).not.toContain("Solo Leveling");
  });

  it("keeps the English main title when there is one, and falls back to any title when there is no English", async () => {
    expect((await get(base({ en: "Tower of Echoes" }, [{ en: "Other Name" }]))).mainTitle).toBe(
      "Tower of Echoes",
    );
    expect((await get(base({ "ko-ro": "Only Romanized" }, []))).mainTitle).toBe("Only Romanized");
  });
});

describe("MangaDexAdapter.listTopRatedKorean", () => {
  const tagList = {
    data: [
      { id: "t-sv", attributes: { name: { en: "Sexual Violence" } } },
      { id: "t-gore", attributes: { name: { en: "Gore" } } },
      { id: "t-inc", attributes: { name: { en: "Incest" } } },
      { id: "t-act", attributes: { name: { en: "Action" } } },
    ],
  };
  const m = (id: string, extra: Record<string, unknown> = {}, tags: string[] = []) => ({
    ...mdManga,
    id,
    attributes: {
      ...mdManga.attributes,
      title: { en: `Title ${id}` },
      contentRating: "safe",
      tags: tags.map((n) => ({ attributes: { name: { en: n }, group: "theme" } })),
      ...extra,
    },
  });
  const opts = { limit: 10, excludedTagNames: ["Sexual Violence", "Gore", "Incest"] };

  it("asks MangaDex for Korean, safe-only, rating-ordered titles and excludes the tags server-side", async () => {
    const { http, urls } = fakeHttp([
      [/manga\/tag/, tagList],
      [/statistics\/manga\?/, { statistics: { a: { rating: { average: 9.1 } } } }],
      [/\/manga\?/, { data: [m("a")] }],
    ]);
    const res = await new MangaDexAdapter(http).listTopRatedKorean(opts);
    const q = decodeURIComponent(urls.find((u) => /\/manga\?/.test(u))!);
    expect(q).toContain("originalLanguage[]=ko");
    expect(q).toContain("contentRating[]=safe");
    expect(q).not.toContain("suggestive");
    expect(q).toContain("order[rating]=desc");
    expect(q).toContain("excludedTagsMode=OR");
    for (const id of ["t-sv", "t-gore", "t-inc"]) expect(q).toContain(`excludedTags[]=${id}`);
    expect(res).toHaveLength(1);
    expect(res[0]!.score).toEqual({ value: 9.1 });
  });

  it("re-checks every record and drops anything not safe, not Korean, or carrying an excluded tag", async () => {
    const { http } = fakeHttp([
      [/manga\/tag/, tagList],
      [/statistics\/manga\?/, { statistics: {} }],
      [
        /\/manga\?/,
        {
          data: [
            m("good", {}, ["Revenge"]),
            m("erotica", { contentRating: "erotica" }),
            m("suggestive", { contentRating: "suggestive" }),
            m("japanese", { originalLanguage: "ja" }),
            m("gore", {}, ["gore"]),
            m("sv", {}, ["Sexual Violence"]),
            m("incest", {}, ["Incest"]),
            m("norating", { contentRating: null }),
          ],
        },
      ],
    ]);
    const res = await new MangaDexAdapter(http).listTopRatedKorean(opts);
    expect(res.map((t) => t.externalId)).toEqual(["good"]);
  });

  it("stops at the limit and refuses to run if an excluded tag cannot be resolved", async () => {
    const many = Array.from({ length: 5 }, (_, i) => m(`id${i}`));
    const { http } = fakeHttp([
      [/manga\/tag/, tagList],
      [/statistics\/manga\?/, { statistics: {} }],
      [/\/manga\?/, { data: many }],
    ]);
    expect(await new MangaDexAdapter(http).listTopRatedKorean({ ...opts, limit: 3 })).toHaveLength(
      3,
    );
    const { http: noTags } = fakeHttp([[/manga\/tag/, { data: [tagList.data[3]] }]]);
    await expect(new MangaDexAdapter(noTags).listTopRatedKorean(opts)).rejects.toThrow(
      /excluded tag/,
    );
  });

  it("still imports when statistics fail", async () => {
    const { http } = fakeHttp([
      [/manga\/tag/, tagList],
      [/statistics\/manga\?/, new Error("stats down")],
      [/\/manga\?/, { data: [m("a")] }],
    ]);
    const res = await new MangaDexAdapter(http).listTopRatedKorean(opts);
    expect(res).toHaveLength(1);
    expect(res[0]!.score).toBeUndefined();
  });
});

describe("MangaDexAdapter.searchTitles policy", () => {
  it("asks for safe content only and drops unsafe or explicitly tagged records", async () => {
    const rec = (id: string, extra: Record<string, unknown> = {}, tags: string[] = []) => ({
      ...mdManga,
      id,
      attributes: {
        ...mdManga.attributes,
        title: { en: `T ${id}` },
        tags: tags.map((n) => ({ attributes: { name: { en: n }, group: "theme" } })),
        ...extra,
      },
    });
    const { http, urls } = fakeHttp([
      [
        /\/manga\?/,
        {
          data: [
            rec("ok"),
            rec("suggestive", { contentRating: "suggestive" }),
            rec("gore", {}, ["Gore"]),
            rec("sv", {}, ["Sexual Violence"]),
          ],
        },
      ],
    ]);
    const res = await new MangaDexAdapter(http).searchTitles("x");
    expect(res.map((t) => t.externalId)).toEqual(["ok"]);
    const q = decodeURIComponent(urls[0]!);
    expect(q).toContain("contentRating[]=safe");
    expect(q).not.toContain("suggestive");
  });
});
