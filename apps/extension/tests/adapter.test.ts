import { describe, expect, it } from "vitest";
import { detect } from "../src/adapter.js";
import { parsePageMessage, parsePopupMessage } from "../src/messages.js";

const page = (path: string, series: string | null, chapter: string | null) => ({
  path,
  text: (sel: string) => (sel.includes("series-title") ? series : sel.includes("chapter-title") ? chapter : null),
});

describe("dummy-site adapter", () => {
  it("reads a normal chapter", () => {
    expect(detect(page("/read/tower-of-ash/chapter-12", "Tower of Ash", "Chapter 12"))).toEqual({
      kind: "CHAPTER", seriesKey: "tower-of-ash", seriesTitle: "Tower of Ash", chapter: "Chapter 12",
    });
  });
  it("reads decimal chapters, where URL and heading agree", () => {
    expect(detect(page("/read/tower-of-ash/chapter-12-5", "Tower of Ash", "Chapter 12.5"))).toMatchObject({ kind: "CHAPTER", chapter: "Chapter 12.5" });
  });
  it("reads special chapters by comparing the heading to the address", () => {
    expect(detect(page("/read/tower-of-ash/side-story-3", "Tower of Ash", "Side Story 3"))).toMatchObject({ kind: "CHAPTER", chapter: "Side Story 3" });
    expect(detect(page("/read/tower-of-ash/prologue", "Tower of Ash", "Prologue"))).toMatchObject({ kind: "CHAPTER", chapter: "Prologue" });
    expect(detect(page("/read/tower-of-ash/extra", "Tower of Ash", "Extra"))).toMatchObject({ kind: "CHAPTER" });
  });
  it("does not guess when the address and heading name different chapters", () => {
    expect(detect(page("/read/ash/chapter-12", "Ash", "Chapter 13"))).toEqual({
      kind: "AMBIGUOUS", seriesKey: "ash", seriesTitle: "Ash", candidates: ["Chapter 13", "12"],
    });
    expect(detect(page("/read/ash/chapter-12", "Ash", "Extra"))).toMatchObject({ kind: "AMBIGUOUS" });
    expect(detect(page("/read/ash/side-story-1", "Ash", "Side Story 2"))).toMatchObject({ kind: "AMBIGUOUS" });
  });
  it("gives up cleanly on missing metadata, broken layout and other pages", () => {
    expect(detect(page("/read/tower-of-ash/c-48201", null, null)).kind).toBe("UNRECOGNISED");
    expect(detect(page("/read/tower-of-ash/chapter-12", "Tower of Ash", null)).kind).toBe("UNRECOGNISED");
    expect(detect(page("/read/tower-of-ash/chapter-12", "  ", "Chapter 12")).kind).toBe("UNRECOGNISED");
    expect(detect(page("/series/tower-of-ash", "Tower of Ash", "x")).kind).toBe("UNRECOGNISED");
    expect(detect(page("/read/tower-of-ash/chapter-12/extra", "T", "Chapter 12")).kind).toBe("UNRECOGNISED");
    expect(detect(page("/read/Tower_Of_Ash/chapter-12", "T", "Chapter 12")).kind).toBe("UNRECOGNISED");
  });
  it("collapses whitespace and rejects absurdly long text", () => {
    expect(detect(page("/read/a/chapter-1", " A \n b ", " Chapter   1 "))).toMatchObject({ seriesTitle: "A b" });
    expect(detect(page("/read/a/chapter-1", "x".repeat(500), "Chapter 1")).kind).toBe("UNRECOGNISED");
  });
});

describe("message validation", () => {
  it("rebuilds page reports field by field and drops anything unexpected", () => {
    const m = parsePageMessage({
      type: "PAGE_READ", adapter: "dummy-reader",
      detection: { kind: "CHAPTER", seriesKey: "a", seriesTitle: "A", chapter: "Chapter 1", extra: "<script>", html: "<b>" },
    });
    expect(m).toEqual({ type: "PAGE_READ", adapter: "dummy-reader", detection: { kind: "CHAPTER", seriesKey: "a", seriesTitle: "A", chapter: "Chapter 1" } });
  });
  it("rejects malformed page reports", () => {
    for (const bad of [null, "x", { type: "PAGE_READ" }, { type: "PAGE_READ", adapter: "d", detection: { kind: "CHAPTER", seriesKey: "", seriesTitle: "A", chapter: "1" } },
      { type: "PAGE_READ", adapter: "d", detection: { kind: "CHAPTER", seriesKey: "a", seriesTitle: "A", chapter: 1 } },
      { type: "PAGE_READ", adapter: "d", detection: { kind: "AMBIGUOUS", seriesKey: "a", seriesTitle: "A", candidates: [] } },
      { type: "PAGE_READ", adapter: "d", detection: { kind: "NOPE" } }]) {
      expect(parsePageMessage(bad)).toBeNull();
    }
  });
  it("popup messages and page reports are separate vocabularies", () => {
    expect(parsePopupMessage({ type: "PAGE_READ", adapter: "d", detection: {} })).toBeNull();
    expect(parsePageMessage({ type: "CONNECT", code: "x", label: "y" })).toBeNull();
  });
  it("validates popup actions", () => {
    expect(parsePopupMessage({ type: "ADD_TO_LIBRARY", tabId: 3, status: "READING" })).toEqual({ type: "ADD_TO_LIBRARY", tabId: 3, status: "READING" });
    expect(parsePopupMessage({ type: "ADD_TO_LIBRARY", tabId: 3, status: "HACKED" })).toBeNull();
    expect(parsePopupMessage({ type: "LINK", tabId: -1, titleId: "x" })).toBeNull();
    expect(parsePopupMessage({ type: "CONFIRM", tabId: "3" })).toBeNull();
    expect(parsePopupMessage({ type: "SEARCH_TITLES", q: "x".repeat(101) })).toBeNull();
  });
});
