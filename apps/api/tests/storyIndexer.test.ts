import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { HashingEmbedder, type Embedder } from "../src/storyFinder/embedder.js";
import { embedPending, refreshRepresentations } from "../src/storyFinder/indexer.js";
import { prisma } from "./helpers.js";

const embedder = new HashingEmbedder();
let withStory: string;
let tagsOnly: string;
let nothing: string;

beforeEach(async () => {
  await prisma.title.deleteMany();
  await prisma.genre.deleteMany();
  const g = await prisma.genre.create({ data: { name: "Action" } });
  withStory = (
    await prisma.title.create({
      data: {
        mainTitle: "Has Story",
        synopsis: "A hero climbs a tower.",
        genres: { create: [{ genreId: g.id }] },
      },
    })
  ).id;
  tagsOnly = (
    await prisma.title.create({
      data: { mainTitle: "Tags Only", genres: { create: [{ genreId: g.id }] } },
    })
  ).id;
  nothing = (await prisma.title.create({ data: { mainTitle: "Nothing" } })).id;
});
afterAll(async () => {
  await prisma.title.deleteMany();
  await prisma.genre.deleteMany();
  await prisma.$disconnect();
});

const embeddedIds = async () =>
  (
    await prisma.$queryRaw<
      { id: string }[]
    >`SELECT id FROM titles WHERE embedding IS NOT NULL ORDER BY id`
  ).map((r) => r.id);

describe("refreshRepresentations", () => {
  it("builds one representation per title with data and sets story quality", async () => {
    const r = await refreshRepresentations(prisma);
    expect(r).toEqual({ scanned: 3, changed: 2, withoutRepresentation: 1 });
    const rows = await prisma.title.findMany({
      select: { id: true, storyRepresentation: true, storyQuality: true },
    });
    const by = Object.fromEntries(rows.map((x) => [x.id, x]));
    expect(by[withStory]).toMatchObject({ storyQuality: "PROVIDER" });
    expect(by[withStory]!.storyRepresentation).toContain("Story: A hero climbs a tower.");
    expect(by[tagsOnly]).toMatchObject({
      storyQuality: "MISSING",
      storyRepresentation: "Genres: Action.",
    });
    expect(by[nothing]).toMatchObject({ storyQuality: "MISSING", storyRepresentation: null });
  });

  it("is idempotent and never downgrades a reviewed quality", async () => {
    await prisma.title.update({ where: { id: withStory }, data: { storyQuality: "VERIFIED" } });
    await refreshRepresentations(prisma);
    expect((await refreshRepresentations(prisma)).changed).toBe(0);
    expect((await prisma.title.findUniqueOrThrow({ where: { id: withStory } })).storyQuality).toBe(
      "VERIFIED",
    );
  });

  it("can be limited to specific titles", async () => {
    const r = await refreshRepresentations(prisma, { titleIds: [withStory] });
    expect(r.scanned).toBe(1);
  });
});

describe("embedPending", () => {
  it("embeds only titles that have a representation, with the right dimension and model", async () => {
    await refreshRepresentations(prisma);
    const res = await embedPending(prisma, embedder);
    expect(res.embedded).toBe(2);
    expect((await embeddedIds()).sort()).toEqual([withStory, tagsOnly].sort());
    const [row] = await prisma.$queryRaw<{ dims: number; embedding_model: string }[]>`
      SELECT vector_dims(embedding) AS dims, embedding_model FROM titles WHERE id = ${withStory}`;
    expect(row).toEqual({ dims: 384, embedding_model: embedder.model });
    expect((await embedPending(prisma, embedder)).embedded).toBe(0);
  });

  it("clears and regenerates an embedding when the representation changes", async () => {
    await refreshRepresentations(prisma);
    await embedPending(prisma, embedder);
    await prisma.title.update({
      where: { id: withStory },
      data: { synopsis: "A hero descends a dungeon." },
    });
    await refreshRepresentations(prisma);
    expect(await embeddedIds()).toEqual([tagsOnly]); // stale embedding cleared immediately
    expect((await embedPending(prisma, embedder)).embedded).toBe(1);
    expect((await embeddedIds()).sort()).toEqual([withStory, tagsOnly].sort());
  });

  it("re-embeds everything when the model changes", async () => {
    await refreshRepresentations(prisma);
    await embedPending(prisma, embedder);
    const other: Embedder = { model: "other-model", embed: (t) => embedder.embed(t) };
    expect((await embedPending(prisma, other)).embedded).toBe(2);
    const models = await prisma.$queryRaw<
      { embedding_model: string }[]
    >`SELECT DISTINCT embedding_model FROM titles WHERE embedding IS NOT NULL`;
    expect(models).toEqual([{ embedding_model: "other-model" }]);
  });

  it("respects a limit and processes in batches", async () => {
    await refreshRepresentations(prisma);
    expect((await embedPending(prisma, embedder, { limit: 1 })).embedded).toBe(1);
    expect((await embedPending(prisma, embedder, { batchSize: 1 })).embedded).toBe(1);
  });
});
