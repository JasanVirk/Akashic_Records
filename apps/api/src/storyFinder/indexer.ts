import type { PrismaClient, StoryQuality } from "@prisma/client";
import { toVectorLiteral, type Embedder } from "./embedder.js";
import { buildRepresentation } from "./representation.js";

// Embedding generation and updates (docs/story-finder.md).
// 1. refreshRepresentations: rebuild each title's single representation from stored data. If the
//    text changed, the old embedding is cleared so it can never describe outdated text.
// 2. embedPending: embed every title that has a representation but no embedding from the CURRENT
//    model. A model change therefore re-embeds everything, one title at a time per batch.

export interface RefreshResult {
  scanned: number;
  changed: number;
  withoutRepresentation: number;
}

export async function refreshRepresentations(
  prisma: PrismaClient,
  opts: { titleIds?: string[] } = {},
): Promise<RefreshResult> {
  const titles = await prisma.title.findMany({
    where: opts.titleIds ? { id: { in: opts.titleIds } } : {},
    select: {
      id: true,
      synopsis: true,
      storyDescription: true,
      storyQuality: true,
      storyRepresentationHash: true,
      genres: { select: { genre: { select: { name: true } } } },
      subgenres: { select: { subgenre: { select: { name: true } } } },
      storyThemes: { select: { storyTheme: { select: { name: true } } } },
    },
  });
  let changed = 0;
  let withoutRepresentation = 0;
  for (const t of titles) {
    const rep = buildRepresentation({
      synopsis: t.synopsis,
      storyDescription: t.storyDescription,
      genres: t.genres.map((g) => g.genre.name),
      subgenres: t.subgenres.map((s) => s.subgenre.name),
      themes: t.storyThemes.map((s) => s.storyTheme.name),
    });
    if (!rep.text) withoutRepresentation++;
    // Never downgrade a reviewed value; otherwise reflect whether real story text exists.
    const quality: StoryQuality =
      t.storyQuality === "VERIFIED" || t.storyQuality === "INFERRED"
        ? t.storyQuality
        : rep.hasStoryText
          ? "PROVIDER"
          : "MISSING";
    if (rep.hash === t.storyRepresentationHash && quality === t.storyQuality) continue;
    changed++;
    await prisma.$executeRaw`
      UPDATE titles
      SET story_representation = ${rep.text}::text,
          story_representation_hash = ${rep.hash}::text,
          story_quality = ${quality}::"StoryQuality",
          embedding = CASE WHEN story_representation_hash IS NOT DISTINCT FROM ${rep.hash}::text THEN embedding ELSE NULL END,
          embedding_model = CASE WHEN story_representation_hash IS NOT DISTINCT FROM ${rep.hash}::text THEN embedding_model ELSE NULL END,
          embedding_generated_at = CASE WHEN story_representation_hash IS NOT DISTINCT FROM ${rep.hash}::text THEN embedding_generated_at ELSE NULL END
      WHERE id = ${t.id}`;
  }
  return { scanned: titles.length, changed, withoutRepresentation };
}

export interface EmbedResult {
  embedded: number;
  elapsedMs: number;
  perTitleMs: number | null;
}

export async function embedPending(
  prisma: PrismaClient,
  embedder: Embedder,
  opts: { batchSize?: number; limit?: number } = {},
): Promise<EmbedResult> {
  const batchSize = opts.batchSize ?? 16;
  const started = Date.now();
  let embedded = 0;
  for (;;) {
    const room = opts.limit === undefined ? batchSize : Math.min(batchSize, opts.limit - embedded);
    if (room <= 0) break;
    const rows = await prisma.$queryRaw<{ id: string; story_representation: string }[]>`
      SELECT id, story_representation FROM titles
      WHERE story_representation IS NOT NULL
        AND (embedding IS NULL OR embedding_model IS DISTINCT FROM ${embedder.model})
      ORDER BY id LIMIT ${room}`;
    if (rows.length === 0) break;
    const vectors = await embedder.embed(rows.map((r) => r.story_representation));
    for (const [i, row] of rows.entries()) {
      await prisma.$executeRaw`
        UPDATE titles
        SET embedding = ${toVectorLiteral(vectors[i]!)}::vector,
            embedding_model = ${embedder.model},
            embedding_generated_at = now()
        WHERE id = ${row.id}`;
    }
    embedded += rows.length;
  }
  const elapsedMs = Date.now() - started;
  return { embedded, elapsedMs, perTitleMs: embedded ? Math.round(elapsedMs / embedded) : null };
}
