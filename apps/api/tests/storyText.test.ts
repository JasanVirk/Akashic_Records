import { describe, expect, it } from "vitest";
import { buildRepresentation } from "../src/storyFinder/representation.js";
import { matchingWords, stem, tokenize, toOrTsQuery } from "../src/storyFinder/text.js";

describe("text helpers", () => {
  it("tokenizes without stop words and short words", () => {
    expect(tokenize("The hero is climbing a tower, to get revenge!")).toEqual([
      "hero",
      "climbing",
      "tower",
      "revenge",
    ]);
    expect(tokenize("the of and it")).toEqual([]);
  });

  it("stems consistently so climbing/climbs/climbed match", () => {
    expect(stem("climbing")).toBe(stem("climbs"));
    expect(stem("climbed")).toBe(stem("climb"));
    expect(stem("glass")).toBe("glass");
  });

  it("returns the user's own words that appear in a text", () => {
    expect(matchingWords("he climbs a tower for revenge", "A porter climbed the tower.")).toEqual([
      "climbs",
      "tower",
    ]);
  });

  it("builds an ANY-word tsquery and never injects quotes", () => {
    expect(toOrTsQuery("tower revenge")).toBe("'tower' | 'revenge'");
    expect(toOrTsQuery("o'brien's tower")).not.toContain("''");
    expect(toOrTsQuery("the of")).toBeNull();
  });
});

describe("story representation", () => {
  it("is built only from tags and story text, never the title", () => {
    const rep = buildRepresentation({
      synopsis: "A porter climbs a tower.",
      storyDescription: null,
      genres: ["Fantasy", "Action"],
      subgenres: [],
      themes: ["Revenge"],
    });
    expect(rep.text).toBe(
      "Genres: Action, Fantasy.\nThemes: Revenge.\nStory: A porter climbs a tower.",
    );
    expect(rep.hasStoryText).toBe(true);
    expect(rep.hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("prefers a reviewed story description over the provider synopsis", () => {
    const rep = buildRepresentation({
      synopsis: "Provider text",
      storyDescription: "Reviewed text",
      genres: [],
      subgenres: [],
      themes: [],
    });
    expect(rep.text).toBe("Story: Reviewed text");
  });

  it("represents a title with tags but no synopsis, and returns null when there is nothing", () => {
    const tagsOnly = buildRepresentation({
      synopsis: null,
      storyDescription: "  ",
      genres: ["Action"],
      subgenres: [],
      themes: [],
    });
    expect(tagsOnly).toMatchObject({ text: "Genres: Action.", hasStoryText: false });
    const empty = buildRepresentation({
      synopsis: "",
      storyDescription: null,
      genres: [],
      subgenres: [],
      themes: [],
    });
    expect(empty).toEqual({ text: null, hash: null, hasStoryText: false });
  });

  it("is deterministic and order-independent for tags", () => {
    const a = buildRepresentation({
      synopsis: null,
      storyDescription: null,
      genres: ["B", "A"],
      subgenres: [],
      themes: [],
    });
    const b = buildRepresentation({
      synopsis: null,
      storyDescription: null,
      genres: ["A", "B", "A"],
      subgenres: [],
      themes: [],
    });
    expect(a.hash).toBe(b.hash);
  });
});
