import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";
import { refreshRepresentations } from "../apps/api/src/storyFinder/indexer.js";

const prisma = new PrismaClient({
  datasources: {
    db: {
      url:
        process.env.TEST_DATABASE_URL ??
        "postgresql://akashic:akashic_dev_password@localhost:5432/akashic_test",
    },
  },
});

test.beforeAll(async () => {
  await prisma.title.deleteMany();
  await prisma.genre.deleteMany();
  await prisma.storyTheme.deleteMany();
  const fantasy = await prisma.genre.create({ data: { name: "Fantasy" } });
  const revenge = await prisma.storyTheme.create({ data: { name: "Revenge" } });
  await prisma.title.create({
    data: {
      mainTitle: "Tower of Ash",
      synopsis:
        "A porter climbs a deadly tower to take revenge on the guild that killed his sister.",
      genres: { create: [{ genreId: fantasy.id }] },
      storyThemes: { create: [{ storyThemeId: revenge.id }] },
    },
  });
  await prisma.title.create({
    data: {
      mainTitle: "Cafe Moonlight",
      synopsis: "Two coworkers slowly fall in love while running a small cafe.",
    },
  });
  await refreshRepresentations(prisma);
});

test.afterAll(async () => {
  await prisma.title.deleteMany();
  await prisma.genre.deleteMany();
  await prisma.storyTheme.deleteMany();
  await prisma.$disconnect();
});

test("describe a half-remembered story and get a ranked, explained result", async ({ page }) => {
  await page.goto("/#/story-finder");
  await expect(page.getByRole("heading", { name: "Story Finder" })).toBeVisible();

  // Searching with nothing entered is refused with a helpful message.
  await page.getByRole("button", { name: "Find stories" }).click();
  await expect(page.getByRole("alert")).toContainText("Describe something you remember");

  await page.getByLabel("What do you remember?").fill("he climbs a tower for revenge");
  await page.getByRole("button", { name: "Find stories" }).click();
  const first = page.getByRole("listitem").filter({ hasText: "Tower of Ash" });
  await expect(first).toBeVisible();
  await expect(first).toContainText("Its story text mentions");
  await expect(first).toContainText("Revenge");
  await expect(page.getByText("Cafe Moonlight")).toHaveCount(0);
  await expect(page.getByText(/Searched 2 of 2 titles/)).toBeVisible();
  // Keyword-only mode never claims a strong match, and says that semantic search is off.
  await expect(page.locator(".badge.strong")).toHaveCount(0);
  await expect(page.getByRole("status")).toContainText("Semantic search is not available");
});

test("an unrelated description is not presented as a confirmed answer", async ({ page }) => {
  await page.goto("/#/story-finder");
  await page.getByLabel("What do you remember?").fill("alien spaceship invasion with giant robots");
  await page.getByRole("button", { name: "Find stories" }).click();
  await expect(page.getByRole("status")).toContainText("No matching titles found");
  await expect(page.locator(".badge.strong")).toHaveCount(0);
});

test("filters narrow the results", async ({ page }) => {
  await page.goto("/#/story-finder");
  await page.getByLabel("What do you remember?").fill("tower cafe");
  await page.getByText("Optional filters").click();
  await page.getByLabel("Fantasy").check();
  await page.getByRole("button", { name: "Find stories" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "Tower of Ash" })).toBeVisible();
  await expect(page.getByText("Cafe Moonlight")).toHaveCount(0);
});
