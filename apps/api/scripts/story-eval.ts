// Runs the reviewed evaluation cases (eval/cases.json) against the current database with the real
// embedding model, then prints hit@1, hit@5, MRR, how often a strong match is claimed wrongly, and
// search latency. Use it to calibrate thresholds (src/storyFinder/search.ts) on REAL titles.
//   npm run story:eval -w @akashic/api
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PrismaClient } from "@prisma/client";
import { config } from "../src/config.js";
import { TransformersEmbedder } from "../src/storyFinder/embedder.js";
import { searchStories } from "../src/storyFinder/search.js";

interface Case {
  id: string;
  description: string;
  genres?: string[];
  themes?: string[];
  expected: string[];
  note?: string;
}

const file = fileURLToPath(new URL("../eval/cases.json", import.meta.url));
if (!existsSync(file)) {
  console.error(
    "eval/cases.json not found. Copy eval/cases.example.json and fill in real, reviewed cases.",
  );
  process.exit(1);
}
const { cases } = JSON.parse(readFileSync(file, "utf8")) as { cases: Case[] };

const prisma = new PrismaClient({ datasources: { db: { url: config.DATABASE_URL } } });
const embedder = new TransformersEmbedder();
try {
  await embedder.embed(["warm up"]); // load the model once so latency reflects steady state
  let hit1 = 0,
    hit5 = 0,
    rrSum = 0,
    scored = 0,
    wrongStrong = 0;
  const latencies: number[] = [];
  for (const c of cases) {
    const t0 = performance.now();
    const res = await searchStories(
      { prisma, embedder },
      {
        description: c.description,
        genres: c.genres ?? [],
        subgenres: [],
        themes: c.themes ?? [],
        limit: 10,
      },
    );
    latencies.push(performance.now() - t0);
    const names = res.results.map((r) => r.mainTitle);
    if (c.expected.length === 0) {
      const strong = res.results.some((r) => r.confidence === "STRONG");
      if (strong) wrongStrong++;
      console.log(`${strong ? "FAIL" : "ok  "} ${c.id}: expected no strong match`);
      continue;
    }
    scored++;
    const rank = Math.min(
      ...c.expected.map((e) => (names.indexOf(e) === -1 ? Infinity : names.indexOf(e) + 1)),
    );
    if (rank === 1) hit1++;
    if (rank <= 5) hit5++;
    if (Number.isFinite(rank)) rrSum += 1 / rank;
    console.log(
      `${rank === 1 ? "ok  " : rank <= 5 ? "warn" : "FAIL"} ${c.id}: rank ${Number.isFinite(rank) ? rank : "not found"} (${res.results[0]?.confidence ?? "no results"})`,
    );
  }
  latencies.sort((a, b) => a - b);
  const pct = (p: number) =>
    latencies[Math.min(latencies.length - 1, Math.floor(p * latencies.length))]!.toFixed(0);
  console.log(`\nCases with an expected title: ${scored}`);
  if (scored)
    console.log(
      `hit@1 ${hit1}/${scored}  hit@5 ${hit5}/${scored}  MRR ${(rrSum / scored).toFixed(2)}`,
    );
  console.log(`Strong matches claimed for no-answer cases: ${wrongStrong}`);
  console.log(
    `Search latency ms: median ${pct(0.5)}, p95 ${pct(0.95)}, max ${latencies[latencies.length - 1]!.toFixed(0)}`,
  );
} finally {
  await prisma.$disconnect();
}
