// Detection for the dummy reading site. It is a pure function over two things only: the page's
// URL path and the text of two headings. It never looks at anything else on the page (no chapter
// text, images or links), so it cannot read or transmit reading content.
//
//   [data-role="series-title"]   [data-role="chapter-title"]

export const ADAPTER_ID = "dummy-reader";

export interface PageReader {
  /** Path of the current page, for example "/read/tower-of-ash/chapter-12". */
  path: string;
  /** Visible text of the first element matching the selector, or null when it is missing. */
  text(selector: string): string | null;
}

export type Detection =
  | { kind: "CHAPTER"; seriesKey: string; seriesTitle: string; chapter: string }
  // The address and the heading name different chapters, so the page cannot be trusted alone.
  | { kind: "AMBIGUOUS"; seriesKey: string; seriesTitle: string; candidates: string[] }
  | { kind: "UNRECOGNISED"; reason: string };

const PATH = /^\/read\/([a-z0-9][a-z0-9-]{0,99})\/([a-z0-9][a-z0-9-]{0,99})\/?$/;
const MAX_TEXT = 200;

const clean = (s: string | null): string | null => {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  return t && t.length <= MAX_TEXT ? t : null;
};
const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
const NUMBER = /^(?:chapter|ch\.?)?\s*(\d+(?:\.\d+)?)$/i;
const numberIn = (heading: string): number | null => {
  const m = NUMBER.exec(heading.trim());
  return m ? Number(m[1]) : null;
};
/** "chapter-12-5" -> 12.5. Other slugs (prologue, side-story-3, c-48201) carry no number. */
const numberInSlug = (slug: string): number | null => {
  const m = /^chapter-(\d+)(?:-(\d+))?$/.exec(slug);
  return m ? Number(m[2] ? `${m[1]}.${m[2]}` : m[1]) : null;
};

export function detect(page: PageReader): Detection {
  const m = PATH.exec(page.path);
  if (!m) return { kind: "UNRECOGNISED", reason: "This is not a chapter page." };
  const [, seriesKey, chapterSlug] = m as unknown as [string, string, string];

  const seriesTitle = clean(page.text('[data-role="series-title"]'));
  const heading = clean(page.text('[data-role="chapter-title"]'));
  if (!seriesTitle || !heading) {
    return { kind: "UNRECOGNISED", reason: "This page does not show a series or chapter title I can read." };
  }

  const fromUrl = numberInSlug(chapterSlug);
  const fromHeading = numberIn(heading);
  const agree =
    fromUrl !== null || fromHeading !== null
      ? fromUrl === fromHeading
      : slugify(heading) === chapterSlug;
  if (agree) return { kind: "CHAPTER", seriesKey, seriesTitle, chapter: heading };

  // Offer both readings and let the user say which one is right.
  const urlLabel = fromUrl !== null ? String(fromUrl) : chapterSlug.replace(/-/g, " ");
  return {
    kind: "AMBIGUOUS",
    seriesKey,
    seriesTitle,
    candidates: heading === urlLabel ? [heading] : [heading, urlLabel],
  };
}
