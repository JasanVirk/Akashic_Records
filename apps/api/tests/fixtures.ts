// SYNTHETIC fixtures written from the documented concepts; they are not captured live responses.
export const MD_ID = "11111111-1111-4111-8111-111111111111";

export const mdManga = {
  id: MD_ID,
  type: "manga",
  attributes: {
    title: { en: "Tower of Echoes" },
    altTitles: [{ ko: "메아리의 탑" }, { ja: "Echo no Tou" }],
    description: { en: "A hunter regresses and climbs the tower to avenge his sister." },
    originalLanguage: "ko",
    status: "ongoing",
    contentRating: "safe",
    tags: [
      { attributes: { name: { en: "Action" }, group: "genre" } },
      { attributes: { name: { en: "Fantasy" }, group: "genre" } },
      { attributes: { name: { en: "Revenge" }, group: "theme" } },
      { attributes: { name: { en: "Time Loop" }, group: "theme" } },
      { attributes: { name: { en: "Long Strip" }, group: "format" } },
    ],
  },
  relationships: [
    { id: "a1", type: "author", attributes: { name: "Han Seo" } },
    { id: "a2", type: "artist", attributes: { name: "Min Ju" } },
    { id: "c1", type: "cover_art", attributes: { fileName: "cover.jpg" } },
  ],
};

export const mdSingle = { result: "ok", data: mdManga };
export const mdList = { result: "ok", data: [mdManga], total: 1 };
export const mdStats = {
  result: "ok",
  statistics: { [MD_ID]: { rating: { average: 8.4, bayesian: 8.1 }, follows: 1200 } },
};

export const malManga = {
  id: 777,
  title: "Tower of Echoes",
  alternative_titles: { synonyms: ["Echo Tower"], en: "Tower of Echoes", ja: "エコーの塔" },
  start_date: "2020-03-14",
  end_date: "2021-02",
  synopsis: "A regressor climbs a tower.",
  mean: 8.77,
  num_scoring_users: 4321,
  media_type: "manhwa",
  status: "currently_publishing",
  genres: [{ name: "Action" }, { name: "Fantasy" }, { name: "Isekai" }],
  num_chapters: 0,
  authors: [{ node: { first_name: "Seo", last_name: "Han" }, role: "Story" }],
};
