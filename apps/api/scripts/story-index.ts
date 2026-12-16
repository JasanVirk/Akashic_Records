// Rebuilds story representations and embeds every title that needs it, then prints timing.
//   npm run story:index -w @akashic/api
// The first run downloads the local embedding model (one time, cached afterwards).
import { PrismaClient } from "@prisma/client";
import { config } from "../src/config.js";
import { TransformersEmbedder } from "../src/storyFinder/embedder.js";
import { embedPending, refreshRepresentations } from "../src/storyFinder/indexer.js";

const prisma = new PrismaClient({ datasources: { db: { url: config.DATABASE_URL } } });
try {
  const rep = await refreshRepresentations(prisma);
  console.log(
    `Representations: ${rep.scanned} titles, ${rep.changed} changed, ${rep.withoutRepresentation} without data`,
  );
  const embedder = new TransformersEmbedder();
  const res = await embedPending(prisma, embedder);
  console.log(
    `Embedded ${res.embedded} titles with ${embedder.model} in ${res.elapsedMs} ms` +
      (res.perTitleMs === null ? "" : ` (${res.perTitleMs} ms/title)`),
  );
} finally {
  await prisma.$disconnect();
}
