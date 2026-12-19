// One-off curated import (owner decision): the top-rated Korean-origin titles on MangaDex,
// "safe" content rating only, excluding titles tagged Sexual Violence, Gore or Incest.
//   npm run import:top-korean -w @akashic/api -- --dry     (list only, writes nothing)
//   npm run import:top-korean -w @akashic/api              (import, default 100)
//   npm run import:top-korean -w @akashic/api -- --limit 50
// Bounded on purpose (plan: targeted imports, no bulk mirroring). Re-running is safe: titles that
// are already mapped are updated through the normal rules (verified fields are never overwritten).
// Similar-looking existing titles are skipped and reported, never merged automatically.
import { PrismaClient } from "@prisma/client";
import { importProviderTitle } from "../src/catalogue/ingest.js";
import { config } from "../src/config.js";
import { ProviderHttpClient } from "../src/providers/http.js";
import { MangaDexAdapter } from "../src/providers/mangadex.js";

const args = process.argv.slice(2);
const dry = args.includes("--dry");
const li = args.indexOf("--limit");
const limit = li === -1 ? 100 : Number(args[li + 1]);
if (!Number.isInteger(limit) || limit < 1 || limit > 300) {
  console.error("--limit must be a whole number from 1 to 300");
  process.exit(1);
}

const EXCLUDED_TAGS = ["Sexual Violence", "Gore", "Incest"];
const adapter = new MangaDexAdapter(
  new ProviderHttpClient({ userAgent: config.PROVIDER_USER_AGENT, minIntervalMs: 300 }),
);

const titles = await adapter.listTopRatedKorean({ limit, excludedTagNames: EXCLUDED_TAGS });
console.log(`MangaDex returned ${titles.length} qualifying titles (limit ${limit}).`);
if (dry) {
  titles.forEach((t, i) =>
    console.log(
      `${String(i + 1).padStart(3)}. ${t.mainTitle}  [${t.score?.value?.toFixed(2) ?? "no score"}] ${t.genres.join("/")}`,
    ),
  );
  console.log("Dry run: nothing was written.");
  process.exit(0);
}

const prisma = new PrismaClient({ datasources: { db: { url: config.DATABASE_URL } } });
const tally = { created: 0, updated: 0, skippedAmbiguous: 0, failed: 0 };
try {
  for (const t of titles) {
    try {
      const r = await importProviderTitle(prisma, t);
      if (r.status === "CREATED") tally.created++;
      else if (r.status === "UPDATED") tally.updated++;
      else {
        tally.skippedAmbiguous++;
        console.log(
          `Skipped "${t.mainTitle}": similar existing title(s) ${r.candidates.map((c) => c.mainTitle).join(", ")}`,
        );
      }
    } catch (err) {
      tally.failed++;
      console.error(`Failed "${t.mainTitle}":`, err instanceof Error ? err.message : "unknown");
    }
  }
  console.log(
    `Done: ${tally.created} created, ${tally.updated} updated, ${tally.skippedAmbiguous} skipped (similar title exists), ${tally.failed} failed.`,
  );
  console.log("Next: npm run story:index -w @akashic/api");
} finally {
  await prisma.$disconnect();
}
