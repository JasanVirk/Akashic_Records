import type { PrismaClient, Provider } from "@prisma/client";
import type { ParsedRow } from "./format.js";

// Matches imported rows to titles that already exist in THIS catalogue. Nothing here creates a
// title or contacts a provider: an entry that cannot be matched is reported, never guessed.

export type Match =
  | { kind: "matched"; titleId: string; mainTitle: string; by: "title-id" | "provider-id" | "title" }
  | { kind: "ambiguous"; candidates: { titleId: string; mainTitle: string }[] }
  | { kind: "unmatched" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function matchRows(
  prisma: PrismaClient,
  rows: ParsedRow[],
): Promise<Map<number, Match>> {
  const result = new Map<number, Match>();

  const byProviderId = async (provider: Provider, externalId: string) => {
    const m = await prisma.externalTitleMapping.findUnique({
      where: { provider_externalId: { provider, externalId } },
      select: { title: { select: { id: true, mainTitle: true } } },
    });
    return m?.title ?? null;
  };

  for (const row of rows) {
    if (row.titleId && UUID.test(row.titleId)) {
      const t = await prisma.title.findUnique({
        where: { id: row.titleId },
        select: { id: true, mainTitle: true },
      });
      if (t) {
        result.set(row.index, { kind: "matched", titleId: t.id, mainTitle: t.mainTitle, by: "title-id" });
        continue;
      }
    }
    const viaProvider =
      (row.mangadexId && (await byProviderId("MANGADEX", row.mangadexId))) ||
      (row.myanimelistId && (await byProviderId("MYANIMELIST", row.myanimelistId))) ||
      null;
    if (viaProvider) {
      result.set(row.index, {
        kind: "matched",
        titleId: viaProvider.id,
        mainTitle: viaProvider.mainTitle,
        by: "provider-id",
      });
      continue;
    }
    // Exact, case-insensitive name match on the main, original or any alternative title.
    const found = await prisma.title.findMany({
      where: {
        OR: [
          { mainTitle: { equals: row.title, mode: "insensitive" } },
          { originalTitle: { equals: row.title, mode: "insensitive" } },
          { alternativeTitles: { some: { name: { equals: row.title, mode: "insensitive" } } } },
        ],
      },
      select: { id: true, mainTitle: true },
      take: 5,
    });
    if (found.length === 1) {
      result.set(row.index, {
        kind: "matched",
        titleId: found[0]!.id,
        mainTitle: found[0]!.mainTitle,
        by: "title",
      });
    } else if (found.length > 1) {
      result.set(row.index, {
        kind: "ambiguous",
        candidates: found.map((t) => ({ titleId: t.id, mainTitle: t.mainTitle })),
      });
    } else {
      result.set(row.index, { kind: "unmatched" });
    }
  }
  return result;
}
