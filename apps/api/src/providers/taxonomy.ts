// Small curated list of broad genres. Anything else from a provider is a story theme.
// Genres, subgenres and story themes stay separate concepts (plan §6.5).
const GENRES = new Set([
  "action",
  "adventure",
  "comedy",
  "drama",
  "fantasy",
  "horror",
  "mystery",
  "romance",
  "sci-fi",
  "slice of life",
  "sports",
  "supernatural",
  "thriller",
  "psychological",
  "historical",
  "tragedy",
]);

const CANONICAL: Record<string, string> = { "science fiction": "Sci-Fi" };

export function titleCase(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .map((w) => (w.length ? w[0]!.toUpperCase() + w.slice(1).toLowerCase() : w))
    .join(" ");
}

export function classifyTag(raw: string): { kind: "genre" | "theme"; name: string } {
  const lower = raw.trim().toLowerCase();
  const canonical = CANONICAL[lower];
  if (canonical) return { kind: "genre", name: canonical };
  if (GENRES.has(lower))
    return { kind: "genre", name: lower === "sci-fi" ? "Sci-Fi" : titleCase(lower) };
  return { kind: "theme", name: titleCase(raw) };
}

export function splitTags(names: string[]): { genres: string[]; themes: string[] } {
  const genres = new Set<string>();
  const themes = new Set<string>();
  for (const n of names) {
    if (!n.trim()) continue;
    const c = classifyTag(n);
    (c.kind === "genre" ? genres : themes).add(c.name);
  }
  return { genres: [...genres], themes: [...themes] };
}
