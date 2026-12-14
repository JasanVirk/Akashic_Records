import { Prisma, type PrismaClient, type Provider, type Title } from "@prisma/client";
import type { ProviderAdapter, ProviderTitle } from "../providers/types.js";

export type ImportResult =
  | { status: "CREATED" | "UPDATED"; titleId: string; skippedVerifiedFields: string[] }
  | { status: "AMBIGUOUS"; candidates: { id: string; mainTitle: string }[] };

export class IngestError extends Error {
  constructor(
    public code:
      "TITLE_NOT_FOUND" | "ALREADY_MAPPED" | "MAPPING_NOT_FOUND" | "PROVIDER_UNAVAILABLE",
    message: string,
  ) {
    super(message);
  }
}

export interface ImportOptions {
  /** Attach this provider record to an existing title (explicit admin decision). */
  linkToTitleId?: string;
  /** Explicitly create a new title even though similar titles exist. */
  createNew?: boolean;
}

type ScalarField =
  | "mainTitle"
  | "originalTitle"
  | "synopsis"
  | "coverReference"
  | "originLanguage"
  | "formatType"
  | "publicationStatus"
  | "publicationStartDate"
  | "publicationEndDate";

const SCALAR_FIELDS: ScalarField[] = [
  "mainTitle",
  "originalTitle",
  "synopsis",
  "coverReference",
  "originLanguage",
  "formatType",
  "publicationStatus",
  "publicationStartDate",
  "publicationEndDate",
];

const sameValue = (a: unknown, b: unknown) =>
  a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : a === b;

/** UNKNOWN is "no information", so it never overwrites real data. */
const hasValue = (field: ScalarField, v: unknown) =>
  v !== undefined &&
  v !== null &&
  !((field === "formatType" || field === "publicationStatus") && v === "UNKNOWN");

function toJson(v: unknown): Prisma.InputJsonValue {
  return v instanceof Date ? v.toISOString() : (v as Prisma.InputJsonValue);
}

async function findCandidates(prisma: PrismaClient, pt: ProviderTitle) {
  const names = [pt.mainTitle, ...pt.altTitles.map((a) => a.name)];
  return prisma.title.findMany({
    where: {
      OR: [
        { mainTitle: { in: names, mode: "insensitive" } },
        { alternativeTitles: { some: { name: { in: names, mode: "insensitive" } } } },
      ],
    },
    select: { id: true, mainTitle: true },
    take: 10,
  });
}

/**
 * Imports one provider record into the shared catalogue.
 * - Existing mapping (provider + external id) -> update that title.
 * - Otherwise similar titles are NOT merged automatically: the caller gets AMBIGUOUS and must
 *   choose linkToTitleId or createNew.
 * - Field rule: a MANUALLY_VERIFIED field is never overwritten; the differing provider value is
 *   recorded as a conflict for admin reconciliation. Another provider's non-empty value is also
 *   kept (first source wins; later sources only fill gaps).
 */
export async function importProviderTitle(
  prisma: PrismaClient,
  pt: ProviderTitle,
  opts: ImportOptions = {},
): Promise<ImportResult> {
  const mapping = await prisma.externalTitleMapping.findUnique({
    where: { provider_externalId: { provider: pt.provider, externalId: pt.externalId } },
  });

  const titleId = mapping?.titleId ?? opts.linkToTitleId;
  if (!mapping && opts.linkToTitleId) {
    const target = await prisma.title.findUnique({
      where: { id: opts.linkToTitleId },
      include: { mappings: true },
    });
    if (!target) throw new IngestError("TITLE_NOT_FOUND", "Title to link was not found");
    if (target.mappings.some((m) => m.provider === pt.provider)) {
      throw new IngestError("ALREADY_MAPPED", `Title already has a ${pt.provider} mapping`);
    }
  }
  if (!titleId && !opts.createNew) {
    const candidates = await findCandidates(prisma, pt);
    if (candidates.length > 0) return { status: "AMBIGUOUS", candidates };
  }

  const now = new Date();
  return prisma.$transaction(
    async (tx) => {
      let title: Title;
      const skipped: string[] = [];
      let created = false;

      if (!titleId) {
        created = true;
        title = await tx.title.create({
          data: {
            mainTitle: pt.mainTitle,
            originalTitle: pt.originalTitle,
            synopsis: pt.synopsis,
            coverReference: pt.coverReference,
            originLanguage: pt.originLanguage,
            formatType: pt.formatType,
            publicationStatus: pt.publicationStatus,
            publicationStartDate: pt.publicationStartDate,
            publicationEndDate: pt.publicationEndDate,
            storyDescription: pt.synopsis,
            storyQuality: pt.synopsis ? "PROVIDER" : "MISSING",
          },
        });
        for (const f of SCALAR_FIELDS) {
          if (hasValue(f, pt[f])) {
            await tx.titleFieldState.create({
              data: { titleId: title.id, fieldName: f, provider: pt.provider, status: "CURRENT" },
            });
          }
        }
      } else {
        title = await tx.title.findUniqueOrThrow({ where: { id: titleId } });
        const states = new Map(
          (await tx.titleFieldState.findMany({ where: { titleId } })).map((s) => [s.fieldName, s]),
        );
        const data: Prisma.TitleUpdateInput = {};
        for (const f of SCALAR_FIELDS) {
          const incoming = pt[f];
          if (!hasValue(f, incoming)) continue;
          const current = title[f];
          const state = states.get(f);

          if (state?.status === "MANUALLY_VERIFIED") {
            if (!sameValue(current, incoming)) {
              skipped.push(f);
              await tx.titleFieldState.update({
                where: { id: state.id },
                data: {
                  conflictValue: toJson(incoming),
                  conflictProvider: pt.provider,
                  conflictAt: now,
                },
              });
            }
            continue;
          }
          const hasCurrent = current !== null && current !== undefined && !(current === "UNKNOWN");
          if (state?.provider && state.provider !== pt.provider && hasCurrent) continue;

          (data as Record<string, unknown>)[f] = incoming;
          await tx.titleFieldState.upsert({
            where: { titleId_fieldName: { titleId: title.id, fieldName: f } },
            create: { titleId: title.id, fieldName: f, provider: pt.provider, status: "CURRENT" },
            update: {
              provider: pt.provider,
              status: "CURRENT",
              conflictValue: Prisma.DbNull,
              conflictProvider: null,
              conflictAt: null,
            },
          });
        }
        if (data.synopsis !== undefined && ["MISSING", "PROVIDER"].includes(title.storyQuality)) {
          data.storyDescription = data.synopsis as string;
          data.storyQuality = "PROVIDER";
        }
        if (Object.keys(data).length > 0)
          title = await tx.title.update({ where: { id: title.id }, data });
      }

      // Alternative titles (nullable language defeats the DB unique index, so dedupe here).
      const existing = await tx.alternativeTitle.findMany({ where: { titleId: title.id } });
      const seen = new Set(existing.map((a) => `${a.name.toLowerCase()}|${a.language ?? ""}`));
      seen.add(`${title.mainTitle.toLowerCase()}|`);
      for (const a of pt.altTitles) {
        const key = `${a.name.toLowerCase()}|${a.language ?? ""}`;
        if (seen.has(key) || a.name === title.mainTitle) continue;
        seen.add(key);
        await tx.alternativeTitle.create({
          data: { titleId: title.id, name: a.name, language: a.language, provider: pt.provider },
        });
      }

      for (const name of pt.genres) {
        const genre = await tx.genre.upsert({ where: { name }, create: { name }, update: {} });
        await tx.titleGenre.createMany({
          data: [{ titleId: title.id, genreId: genre.id }],
          skipDuplicates: true,
        });
      }
      for (const name of pt.themes) {
        const theme = await tx.storyTheme.upsert({ where: { name }, create: { name }, update: {} });
        await tx.titleStoryTheme.createMany({
          data: [
            {
              titleId: title.id,
              storyThemeId: theme.id,
              quality: "PROVIDER",
              provider: pt.provider,
            },
          ],
          skipDuplicates: true,
        });
      }
      for (const c of pt.creators) {
        const creator =
          (await tx.creator.findFirst({ where: { name: c.name } })) ??
          (await tx.creator.create({ data: { name: c.name } }));
        await tx.titleCreator.createMany({
          data: [{ titleId: title.id, creatorId: creator.id, role: c.role }],
          skipDuplicates: true,
        });
      }

      // Provider values stay per provider, never merged or averaged.
      const providerData = {
        score: pt.score?.value,
        scoreCount: pt.score?.count,
        reportedChapterCount: pt.reportedChapterCount,
        reportedStatus: pt.reportedStatus,
        status: "CURRENT" as const,
        retrievedAt: pt.retrievedAt,
      };
      await tx.providerTitleData.upsert({
        where: { titleId_provider: { titleId: title.id, provider: pt.provider } },
        create: { titleId: title.id, provider: pt.provider, ...providerData },
        update: providerData,
      });

      await tx.externalTitleMapping.upsert({
        where: { provider_externalId: { provider: pt.provider, externalId: pt.externalId } },
        create: {
          titleId: title.id,
          provider: pt.provider,
          externalId: pt.externalId,
          externalUrl: pt.externalUrl,
          lastSyncedAt: now,
          lastAttemptAt: now,
        },
        update: { externalUrl: pt.externalUrl, lastSyncedAt: now, lastAttemptAt: now },
      });

      return {
        status: created ? ("CREATED" as const) : ("UPDATED" as const),
        titleId: title.id,
        skippedVerifiedFields: skipped,
      };
    },
    { timeout: 20000 },
  );
}

/**
 * Re-syncs an existing mapping. A failed fetch only records the attempt; existing data
 * (and every user's library) is untouched.
 */
export async function syncMapping(
  prisma: PrismaClient,
  adapters: Partial<Record<Provider, ProviderAdapter>>,
  mappingId: string,
): Promise<ImportResult> {
  const mapping = await prisma.externalTitleMapping.findUnique({ where: { id: mappingId } });
  if (!mapping) throw new IngestError("MAPPING_NOT_FOUND", "Mapping not found");
  const adapter = adapters[mapping.provider];
  if (!adapter)
    throw new IngestError("PROVIDER_UNAVAILABLE", `${mapping.provider} is not configured`);

  await prisma.externalTitleMapping.update({
    where: { id: mapping.id },
    data: { lastAttemptAt: new Date() },
  });
  const fresh = await adapter.getTitle(mapping.externalId); // throws on failure; lastSyncedAt unchanged
  return importProviderTitle(prisma, fresh);
}
