// Scenarios for the dummy reading site. Each one changes what the chapter pages present, so every
// detection case of the extension can be tested without a real website.

export const SCENARIOS = [
  "normal",
  "decimal",
  "special",
  "unknown",
  "ambiguous",
  "broken-layout",
] as const;
export type Scenario = (typeof SCENARIOS)[number];

export const SCENARIO_HELP: Record<Scenario, string> = {
  normal: "Whole-number chapters (Chapter 12). URL, heading and metadata agree.",
  decimal: "Includes decimal chapters such as Chapter 12.5.",
  special: "Includes Prologue, Side Story 3 and Extra, which cannot be compared with numbers.",
  unknown: "Pages carry no usable title or chapter metadata (opaque ids, generic heading).",
  ambiguous:
    "The URL and the heading disagree, and the series title (Ash) is a name many titles share.",
  "broken-layout":
    "Same URLs as normal, but the markup the adapter reads is missing, so detection must fail and the manual update must still work.",
};

export const isScenario = (v: string): v is Scenario => (SCENARIOS as readonly string[]).includes(v);

export interface Series {
  slug: string;
  title: string;
}

export const SERIES: Series[] = [
  { slug: "tower-of-ash", title: "Tower of Ash" },
  { slug: "cafe-moonlight", title: "Cafe Moonlight" },
  // A deliberately generic name, used by the ambiguous scenario.
  { slug: "ash", title: "Ash" },
];

export interface Chapter {
  /** Last URL segment. */
  slug: string;
  /** The chapter label the page heading shows. Empty when the scenario shows none. */
  label: string;
}

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const numbered = (n: number): Chapter => ({
  slug: `chapter-${String(n).replace(".", "-")}`,
  label: `Chapter ${n}`,
});

export function chaptersFor(scenario: Scenario): Chapter[] {
  switch (scenario) {
    case "decimal":
      return range(1, 30).flatMap((n) => (n >= 10 && n <= 15 ? [numbered(n), numbered(n + 0.5)] : [numbered(n)]));
    case "special":
      return [
        { slug: "prologue", label: "Prologue" },
        ...range(1, 5).map(numbered),
        { slug: "side-story-1", label: "Side Story 1" },
        { slug: "side-story-2", label: "Side Story 2" },
        { slug: "side-story-3", label: "Side Story 3" },
        ...range(6, 10).map(numbered),
        { slug: "extra", label: "Extra" },
      ];
    case "unknown":
      return range(48201, 48230).map((id) => ({ slug: `c-${id}`, label: "" }));
    default:
      return range(1, 60).map(numbered);
  }
}

export const findSeries = (slug: string) => SERIES.find((s) => s.slug === slug);
