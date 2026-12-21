import {
  chaptersFor,
  SCENARIOS,
  SCENARIO_HELP,
  SERIES,
  type Chapter,
  type Scenario,
  type Series,
} from "./scenarios.js";

// HTML for the dummy reading site. Pages contain placeholder text only: no chapter text, no
// images, and no scripts. The extension adapter reads the URL and two headings, nothing else:
//   [data-role="series-title"]   and   [data-role="chapter-title"]
// (see docs/extension-design.md). The ambiguous, unknown and broken-layout scenarios change what
// those provide.

export const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const withScenario = (path: string, scenario: Scenario) => `${path}?scenario=${scenario}`;

function layout(title: string, body: string, scenario: Scenario): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
body{font:16px/1.5 system-ui,sans-serif;max-width:46rem;margin:1.5rem auto;padding:0 1rem;color:#1b1b1f}
nav a,li a{margin-right:.75rem}
.banner{background:#fff4d6;border:1px solid #e0c36a;padding:.5rem .75rem;border-radius:6px}
.placeholder{background:#eee;border:1px dashed #999;padding:3rem 1rem;text-align:center;color:#555}
</style>
</head>
<body>
<p class="banner">Dummy reading site for testing. Scenario: <strong>${esc(scenario)}</strong>.
All pages are placeholders; there is no chapter content.</p>
${body}
</body>
</html>
`;
}

export function renderHome(scenario: Scenario): string {
  const options = SCENARIOS.map(
    (s) => `<li><a href="${withScenario("/", s)}">${esc(s)}</a>${s === scenario ? " (current)" : ""}: ${esc(SCENARIO_HELP[s])}</li>`,
  ).join("\n");
  const series = SERIES.map(
    (s) => `<li><a href="${withScenario(`/series/${s.slug}`, scenario)}">${esc(s.title)}</a></li>`,
  ).join("\n");
  const first = chaptersFor(scenario)[11] ?? chaptersFor(scenario)[0]!;
  return layout(
    "Dummy reader",
    `<h1>Dummy reader</h1>
<h2>Scenario</h2>
<ul>${options}</ul>
<h2>Series</h2>
<ul>${series}</ul>
<h2>Quick actions (Tower of Ash)</h2>
<ul>
<li><a href="${withScenario(`/read/tower-of-ash/${first.slug}`, scenario)}">Open a chapter</a>, then use its links to reload, open it again, move on, jump or go back.</li>
</ul>`,
    scenario,
  );
}

export function renderSeries(series: Series, scenario: Scenario): string {
  const items = chaptersFor(scenario)
    .map(
      (c, i) =>
        `<li><a href="${withScenario(`/read/${series.slug}/${c.slug}`, scenario)}">${esc(c.label || `Page ${i + 1}`)}</a></li>`,
    )
    .join("\n");
  return layout(
    `${series.title} - chapters`,
    `<nav><a href="${withScenario("/", scenario)}">Home</a></nav>
<h1>${esc(series.title)}</h1>
<ul>${items}</ul>`,
    scenario,
  );
}

/** What the page heading shows. ambiguous deliberately disagrees with the URL. */
function headings(scenario: Scenario, series: Series, chapters: Chapter[], index: number) {
  const chapter = chapters[index]!;
  if (scenario === "ambiguous") {
    const other = chapters[index + 1] ?? chapters[Math.max(0, index - 1)]!;
    return { seriesTitle: series.title, chapterTitle: other.label };
  }
  return { seriesTitle: series.title, chapterTitle: chapter.label };
}

export function renderChapter(series: Series, chapterSlug: string, scenario: Scenario): string | null {
  const chapters = chaptersFor(scenario);
  const index = chapters.findIndex((c) => c.slug === chapterSlug);
  if (index < 0) return null;
  const chapter = chapters[index]!;
  const prev = chapters[index - 1];
  const next = chapters[index + 1];
  const link = (c: Chapter | undefined, text: string) =>
    c ? `<a href="${withScenario(`/read/${series.slug}/${c.slug}`, scenario)}">${text}</a>` : "";
  const here = withScenario(`/read/${series.slug}/${chapter.slug}`, scenario);
  const jump = chapters[Math.min(index + 10, chapters.length - 1)]!;
  const back = chapters[Math.max(index - 5, 0)]!;

  const controls = `<nav>
${link(prev, "Previous")}
${link(next, "Next")}
<a href="${withScenario(`/series/${series.slug}`, scenario)}">Chapter list</a>
<a href="${here}">Open this page again</a>
${link(jump, "Jump ahead 10")}
${link(back, "Go back 5")}
</nav>`;
  const placeholder = `<div class="placeholder">Placeholder page. There is no chapter content here.</div>`;
  const { seriesTitle, chapterTitle } = headings(scenario, series, chapters, index);

  let main: string;
  if (scenario === "unknown") {
    main = `<main><h1>Reader</h1><p>Page ${index + 1}</p>${placeholder}</main>`;
  } else if (scenario === "broken-layout") {
    main = `<main><div class="t1">${esc(seriesTitle)}</div><div class="t2">${esc(chapterTitle)}</div>${placeholder}</main>`;
  } else {
    main = `<main data-series-key="${esc(series.slug)}" data-chapter-key="${esc(chapter.slug)}">
<h1 data-role="series-title">${esc(seriesTitle)}</h1>
<h2 data-role="chapter-title">${esc(chapterTitle)}</h2>
${placeholder}
</main>`;
  }
  return layout(
    scenario === "unknown" ? "Reader" : `${seriesTitle} - ${chapterTitle}`,
    `${controls}\n${main}\n${controls}`,
    scenario,
  );
}
