import { createHash } from "node:crypto";

// The single story representation of a title (plan §6.4). Built ONLY from stored catalogue data:
// genres, subgenres, story themes and the synopsis / story description. The title's own name is
// deliberately left out so no plot is inferred from a name and a query is not matched on titles.

export interface RepresentationInput {
  synopsis: string | null;
  storyDescription: string | null;
  genres: string[];
  subgenres: string[];
  themes: string[];
}

export interface Representation {
  /** Null when there is nothing reliable to represent (no tags and no story text). */
  text: string | null;
  hash: string | null;
  hasStoryText: boolean;
}

const clean = (s: string | null) => (s ?? "").replace(/\s+/g, " ").trim();
const list = (xs: string[]) => [...new Set(xs.map((x) => x.trim()).filter(Boolean))].sort();

export function buildRepresentation(input: RepresentationInput): Representation {
  // An admin-reviewed story description wins over the raw provider synopsis.
  const story = clean(input.storyDescription) || clean(input.synopsis);
  const parts: string[] = [];
  const genres = list(input.genres);
  const subgenres = list(input.subgenres);
  const themes = list(input.themes);
  if (genres.length) parts.push(`Genres: ${genres.join(", ")}.`);
  if (subgenres.length) parts.push(`Subgenres: ${subgenres.join(", ")}.`);
  if (themes.length) parts.push(`Themes: ${themes.join(", ")}.`);
  if (story) parts.push(`Story: ${story}`);
  if (parts.length === 0) return { text: null, hash: null, hasStoryText: false };
  const text = parts.join("\n");
  return {
    text,
    hash: createHash("sha256").update(text).digest("hex"),
    hasStoryText: story.length > 0,
  };
}
