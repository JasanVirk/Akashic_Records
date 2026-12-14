import { describe, expect, it } from "vitest";
import { parseChapterLabel } from "./chapter.js";

describe("parseChapterLabel", () => {
  it("parses integers and decimals", () => {
    expect(parseChapterLabel("12")).toEqual({ label: "12", sortValue: 12 });
    expect(parseChapterLabel("12.5")).toEqual({ label: "12.5", sortValue: 12.5 });
  });
  it("handles a chapter prefix but keeps the original label", () => {
    expect(parseChapterLabel("Chapter 7")).toEqual({ label: "Chapter 7", sortValue: 7 });
  });
  it("keeps non-numeric labels with a null sort value", () => {
    expect(parseChapterLabel("Side Story 3")).toEqual({ label: "Side Story 3", sortValue: null });
  });
  it("rejects empty labels", () => {
    expect(() => parseChapterLabel("   ")).toThrow();
  });
});
