// Small text helpers shared by keyword matching and explanations. No plot is inferred here:
// these only tokenize what the user typed and what is already stored.

const STOPWORDS = new Set(
  (
    "a an and are as at be but by can for from had has have he her his i if in into is it its " +
    "me my no not of on or our she so that the their them then there they this to was we were " +
    "what when where which who will with you your about after also been being both could did " +
    "do does done each get got how just like more most much one only other out over really " +
    "remember remembered some something story manhwa webtoon comic read reading"
  ).split(" "),
);

/** Very light stemmer so "climbing"/"climbs" match "climb". Applied to both sides identically. */
export function stem(word: string): string {
  let w = word.toLowerCase();
  if (w.length > 5 && w.endsWith("ing")) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith("ies")) w = w.slice(0, -3) + "y";
  else if (w.length > 4 && w.endsWith("ed")) w = w.slice(0, -2);
  else if (w.length > 4 && w.endsWith("es")) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) w = w.slice(0, -1);
  return w;
}

/** Lowercase word tokens (letters/digits only), without stop words or very short words. */
export function tokenize(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter(
    (t) => t.length >= 3 && !STOPWORDS.has(t),
  );
}

/** Distinct stems of the meaningful words in a text. */
export function stems(text: string): Set<string> {
  return new Set(tokenize(text).map(stem));
}

/** Original words from `query` whose stem appears in `target` (shown back to the user). */
export function matchingWords(query: string, target: string): string[] {
  const have = stems(target);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const w of tokenize(query)) {
    const s = stem(w);
    if (have.has(s) && !seen.has(s)) {
      seen.add(s);
      out.push(w);
    }
  }
  return out;
}

/** Postgres tsquery that matches ANY meaningful word (imprecise memories should still match). */
export function toOrTsQuery(query: string): string | null {
  const words = [...new Set(tokenize(query))];
  return words.length ? words.map((w) => `'${w.replace(/'/g, "")}'`).join(" | ") : null;
}
