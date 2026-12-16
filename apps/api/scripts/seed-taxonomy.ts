// Seeds the curated genre / subgenre / story-theme taxonomy (plan §6.5). Idempotent: it only adds
// missing entries, never edits or deletes, so manual curation and provider imports are safe.
//   npm run taxonomy:seed -w @akashic/api
// Names go through the same normalizer as provider imports, so imported tags and curated tags
// are the same rows instead of near-duplicates.
import { PrismaClient } from "@prisma/client";
import { config } from "../src/config.js";
import { classifyTag } from "../src/providers/taxonomy.js";

const GENRES = [
  "Action",
  "Adventure",
  "Comedy",
  "Drama",
  "Fantasy",
  "Historical",
  "Horror",
  "Mystery",
  "Psychological",
  "Romance",
  "Sci-Fi",
  "Slice of Life",
  "Sports",
  "Supernatural",
  "Thriller",
  "Tragedy",
];

// Subgenres belong to one genre. Kept short: only distinctions users actually remember.
const SUBGENRES: Record<string, string[]> = {
  Fantasy: ["Dark Fantasy", "High Fantasy", "Urban Fantasy"],
  Romance: ["Slow Burn", "Love Triangle", "Arranged Marriage", "Enemies to Lovers"],
  "Sci-Fi": ["Post-Apocalyptic", "Cyberpunk"],
  Action: ["Martial Arts Action", "Survival Action"],
};

// Story themes / elements: plot concepts, not broad genres. Many-to-many with titles.
const THEMES = [
  "Revenge",
  "Regression",
  "Reincarnation",
  "Transmigration",
  "Time Travel",
  "Tower Climbing",
  "Dungeon",
  "Academy",
  "Martial Arts",
  "Cultivation",
  "Isekai",
  "Survival",
  "Monsters",
  "Magic",
  "Overpowered Protagonist",
  "Game System",
  "Villainess",
  "Military",
  "School Life",
  "Betrayal",
  "Guild",
  "Necromancy",
  "Family Drama",
  "Underdog",
];

const prisma = new PrismaClient({ datasources: { db: { url: config.DATABASE_URL } } });
const canon = (s: string) => classifyTag(s).name;
const added = { genres: 0, subgenres: 0, themes: 0 };
try {
  const genreIds = new Map<string, string>();
  for (const raw of GENRES) {
    const name = canon(raw);
    const existing = await prisma.genre.findUnique({ where: { name } });
    const g = existing ?? (await prisma.genre.create({ data: { name } }));
    if (!existing) added.genres++;
    genreIds.set(name, g.id);
  }
  for (const [genre, subs] of Object.entries(SUBGENRES)) {
    const genreId = genreIds.get(canon(genre));
    if (!genreId) throw new Error(`Unknown genre in SUBGENRES: ${genre}`);
    for (const name of subs) {
      const where = { genreId_name: { genreId, name } };
      if (!(await prisma.subgenre.findUnique({ where }))) {
        await prisma.subgenre.create({ data: { genreId, name } });
        added.subgenres++;
      }
    }
  }
  for (const raw of THEMES) {
    const name = canon(raw);
    if (!(await prisma.storyTheme.findUnique({ where: { name } }))) {
      await prisma.storyTheme.create({ data: { name } });
      added.themes++;
    }
  }
  console.log(
    `Taxonomy seeded: +${added.genres} genres, +${added.subgenres} subgenres, +${added.themes} themes`,
  );
} finally {
  await prisma.$disconnect();
}
