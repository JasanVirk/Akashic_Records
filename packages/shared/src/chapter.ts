export interface ParsedChapter {
  /** The label exactly as the user/source gave it (trimmed only). Never altered. */
  label: string;
  /** Optional numeric value for sorting; null when the label is not safely numeric. */
  sortValue: number | null;
}

const NUMERIC = /^(?:ch(?:apter|\.)?\s*)?(\d+(?:\.\d+)?)$/i;

/**
 * Preserves the original label and derives a sort value only when unambiguous.
 * "12" -> 12, "12.5" -> 12.5, "Chapter 7" -> 7, "Side Story 3" -> null.
 * Non-numeric labels are kept as-is; we do not guess a number (no destructive parsing).
 */
export function parseChapterLabel(input: string): ParsedChapter {
  const label = input.trim();
  if (label.length === 0) throw new Error("Chapter label must not be empty");
  if (label.length > 100) throw new Error("Chapter label too long");
  const match = NUMERIC.exec(label);
  const raw = match?.[1];
  const value = raw === undefined ? NaN : Number(raw);
  return { label, sortValue: Number.isFinite(value) ? value : null };
}
