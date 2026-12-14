import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { importProviderTitle, syncMapping } from "../src/catalogue/ingest.js";
import type { ProviderAdapter, ProviderTitle } from "../src/providers/types.js";
import { prisma } from "./helpers.js";

async function clean() {
  await prisma.title.deleteMany();
  await prisma.creator.deleteMany();
  await prisma.genre.deleteMany();
  await prisma.storyTheme.deleteMany();
}
beforeEach(clean);
afterAll(async () => {
  await clean();
  await prisma.$disconnect();
});

const base = (over: Partial<ProviderTitle> = {}): ProviderTitle => ({
  provider: "MANGADEX",
  externalId: "md-1",
  mainTitle: "Tower of Echoes",
  altTitles: [{ name: "Echo Tower", language: "en" }],
  synopsis: "A hunter regresses and climbs a tower.",
  originLanguage: "ko",
  formatType: "MANHWA",
  publicationStatus: "ONGOING",
  genres: ["Action", "Fantasy"],
  themes: ["Revenge"],
  creators: [{ name: "Han Seo", role: "AUTHOR" }],
  coverReference: "mangadex:md-1/c.jpg",
  score: { value: 8.4 },
  retrievedAt: new Date("2026-01-01T00:00:00Z"),
  ...over,
});

describe("importProviderTitle", () => {
  it("creates a normalized title with mapping, provenance and story foundation", async () => {
    const res = await importProviderTitle(prisma, base());
    expect(res.status).toBe("CREATED");
    const titleId = (res as { titleId: string }).titleId;
    const t = await prisma.title.findUniqueOrThrow({
      where: { id: titleId },
      include: {
        genres: true,
        storyThemes: true,
        mappings: true,
        providerData: true,
        alternativeTitles: true,
        fieldStates: true,
      },
    });
    expect(t.genres).toHaveLength(2);
    expect(t.storyThemes).toHaveLength(1);
    expect(t.alternativeTitles).toHaveLength(1);
    expect(t.storyDescription).toBe(t.synopsis);
    expect(t.storyQuality).toBe("PROVIDER");
    expect(t.mappings[0]).toMatchObject({ provider: "MANGADEX", externalId: "md-1" });
    expect(t.mappings[0]!.lastSyncedAt).toBeInstanceOf(Date);
    expect(Number(t.providerData[0]!.score)).toBe(8.4);
    expect(t.fieldStates.find((s) => s.fieldName === "synopsis")?.provider).toBe("MANGADEX");
  });

  it("is idempotent: re-import updates the same title without duplicates", async () => {
    await importProviderTitle(prisma, base());
    const again = await importProviderTitle(
      prisma,
      base({ altTitles: [{ name: "Echo Tower", language: "en" }] }),
    );
    expect(again.status).toBe("UPDATED");
    expect(await prisma.title.count()).toBe(1);
    expect(await prisma.alternativeTitle.count()).toBe(1);
    expect(await prisma.titleGenre.count()).toBe(2);
    expect(await prisma.externalTitleMapping.count()).toBe(1);
  });

  it("does not auto-merge similar titles: returns AMBIGUOUS until the admin decides", async () => {
    const first = (await importProviderTitle(prisma, base())) as { titleId: string };
    const mal = base({
      provider: "MYANIMELIST",
      externalId: "777",
      mainTitle: "tower of echoes",
      score: { value: 8.77, count: 10 },
    });
    const amb = await importProviderTitle(prisma, mal);
    expect(amb.status).toBe("AMBIGUOUS");
    expect(await prisma.title.count()).toBe(1);

    const linked = await importProviderTitle(prisma, mal, { linkToTitleId: first.titleId });
    expect(linked.status).toBe("UPDATED");
    expect(await prisma.title.count()).toBe(1);
    // Scores stay separate per provider.
    const data = await prisma.providerTitleData.findMany({ where: { titleId: first.titleId } });
    expect(data.map((d) => d.provider).sort()).toEqual(["MANGADEX", "MYANIMELIST"]);
  });

  it("createNew forces a separate title", async () => {
    await importProviderTitle(prisma, base());
    const res = await importProviderTitle(
      prisma,
      base({ provider: "MYANIMELIST", externalId: "9" }),
      { createNew: true },
    );
    expect(res.status).toBe("CREATED");
    expect(await prisma.title.count()).toBe(2);
  });

  it("refuses to link a second mapping of the same provider to one title", async () => {
    const first = (await importProviderTitle(prisma, base())) as { titleId: string };
    await expect(
      importProviderTitle(prisma, base({ externalId: "md-2" }), { linkToTitleId: first.titleId }),
    ).rejects.toMatchObject({ code: "ALREADY_MAPPED" });
  });

  it("never overwrites a MANUALLY_VERIFIED field; records the conflict instead", async () => {
    const { titleId } = (await importProviderTitle(prisma, base())) as { titleId: string };
    await prisma.title.update({
      where: { id: titleId },
      data: { synopsis: "Admin-corrected synopsis." },
    });
    await prisma.titleFieldState.update({
      where: { titleId_fieldName: { titleId, fieldName: "synopsis" } },
      data: { status: "MANUALLY_VERIFIED" },
    });

    const res = await importProviderTitle(
      prisma,
      base({ synopsis: "Provider changed this text.", mainTitle: "Tower of Echoes: Renewed" }),
    );
    expect(res).toMatchObject({ status: "UPDATED", skippedVerifiedFields: ["synopsis"] });

    const t = await prisma.title.findUniqueOrThrow({ where: { id: titleId } });
    expect(t.synopsis).toBe("Admin-corrected synopsis.");
    expect(t.mainTitle).toBe("Tower of Echoes: Renewed"); // unverified fields still refresh
    const state = await prisma.titleFieldState.findUniqueOrThrow({
      where: { titleId_fieldName: { titleId, fieldName: "synopsis" } },
    });
    expect(state.status).toBe("MANUALLY_VERIFIED");
    expect(state.conflictValue).toBe("Provider changed this text.");
    expect(state.conflictProvider).toBe("MANGADEX");
  });

  it("first source wins: a second provider only fills gaps, never replaces", async () => {
    const { titleId } = (await importProviderTitle(
      prisma,
      base({ originLanguage: undefined }),
    )) as { titleId: string };
    await importProviderTitle(
      prisma,
      base({
        provider: "MYANIMELIST",
        externalId: "777",
        synopsis: "MAL text",
        originLanguage: "ko",
      }),
      { linkToTitleId: titleId },
    );
    const t = await prisma.title.findUniqueOrThrow({ where: { id: titleId } });
    expect(t.synopsis).toBe("A hunter regresses and climbs a tower."); // MangaDex text kept
    expect(t.originLanguage).toBe("ko"); // gap filled
  });

  it("UNKNOWN format/status never overwrites known data", async () => {
    await importProviderTitle(prisma, base());
    await importProviderTitle(
      prisma,
      base({ formatType: "UNKNOWN", publicationStatus: "UNKNOWN" }),
    );
    const t = await prisma.title.findFirstOrThrow();
    expect(t.formatType).toBe("MANHWA");
    expect(t.publicationStatus).toBe("ONGOING");
  });
});

describe("syncMapping", () => {
  it("a failed sync keeps data and lastSyncedAt, but records the attempt", async () => {
    await importProviderTitle(prisma, base());
    const mapping = await prisma.externalTitleMapping.findFirstOrThrow();
    const before = mapping.lastSyncedAt!;
    await new Promise((r) => setTimeout(r, 15));

    const failing: ProviderAdapter = {
      provider: "MANGADEX",
      searchTitles: async () => [],
      getTitle: async () => {
        throw new Error("provider down");
      },
    };
    await expect(syncMapping(prisma, { MANGADEX: failing }, mapping.id)).rejects.toThrow(
      "provider down",
    );

    const after = await prisma.externalTitleMapping.findUniqueOrThrow({
      where: { id: mapping.id },
    });
    expect(after.lastSyncedAt!.getTime()).toBe(before.getTime());
    expect(after.lastAttemptAt!.getTime()).toBeGreaterThan(before.getTime());
    expect((await prisma.title.findFirstOrThrow()).synopsis).toBe(
      "A hunter regresses and climbs a tower.",
    );
  });

  it("a successful sync refreshes data and lastSyncedAt", async () => {
    await importProviderTitle(prisma, base());
    const mapping = await prisma.externalTitleMapping.findFirstOrThrow();
    const ok: ProviderAdapter = {
      provider: "MANGADEX",
      searchTitles: async () => [],
      getTitle: async () => base({ publicationStatus: "COMPLETED", score: { value: 9 } }),
    };
    await new Promise((r) => setTimeout(r, 15));
    await syncMapping(prisma, { MANGADEX: ok }, mapping.id);
    expect((await prisma.title.findFirstOrThrow()).publicationStatus).toBe("COMPLETED");
    const after = await prisma.externalTitleMapping.findUniqueOrThrow({
      where: { id: mapping.id },
    });
    expect(after.lastSyncedAt!.getTime()).toBeGreaterThan(mapping.lastSyncedAt!.getTime());
  });
});
