import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";

const prisma = new PrismaClient({
  datasources: {
    db: {
      url:
        process.env.TEST_DATABASE_URL ??
        "postgresql://akashic:akashic_dev_password@localhost:5432/akashic_test",
    },
  },
});

const EMAIL = "e2e-reader@example.com";
const PASSWORD = "e2e-passphrase-12345";

test.beforeAll(async () => {
  await prisma.user.deleteMany();
  await prisma.title.deleteMany();
  await prisma.genre.deleteMany();
  const action = await prisma.genre.create({ data: { name: "Action" } });
  await prisma.title.create({
    data: {
      mainTitle: "E2E Tower",
      formatType: "MANHWA",
      publicationStatus: "ONGOING",
      synopsis: "A tower to climb.",
      alternativeTitles: { create: [{ name: "Spire of Tests" }] },
      genres: { create: [{ genreId: action.id }] },
    },
  });
  await prisma.title.create({
    data: {
      mainTitle: "E2E Garden",
      formatType: "WEBTOON",
      publicationStatus: "COMPLETED",
      genres: { create: [{ genreId: action.id }] },
    },
  });
});

test.afterAll(async () => {
  await prisma.user.deleteMany();
  await prisma.title.deleteMany();
  await prisma.genre.deleteMany();
  await prisma.$disconnect();
});

test("register, search, add to library, update progress, and find it again after logging back in", async ({
  page,
}) => {
  // Register
  await page.goto("/#/register");
  await page.getByLabel("Display name").fill("E2E Reader");
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("E2E Reader")).toBeVisible();

  // Search by an alias, then open the title
  await page.getByLabel("Search titles").fill("spire of tests");
  await page.getByRole("button", { name: "Search" }).click();
  await expect(page.getByText("E2E Tower")).toBeVisible();
  await expect(page.getByText("E2E Garden")).toHaveCount(0);
  await page.getByRole("link", { name: /E2E Tower/ }).click();
  await expect(page.getByRole("heading", { name: "E2E Tower" })).toBeVisible();
  await expect(page.getByText("Scores are shown per source and are never combined.")).toBeVisible();

  // Add to library and record a non-numeric chapter label
  await page.getByLabel("Add to library as").selectOption("READING");
  await page.getByLabel("Last chapter read").fill("Side Story 3");
  await page.getByRole("button", { name: "Save progress" }).click();
  // The checkbox reflects the saved server state, so wait for it rather than assuming it flips instantly.
  await page.getByLabel("Favourite").click();
  await expect(page.getByLabel("Favourite")).toBeChecked();

  // It shows under Continue reading with the exact label
  await page.getByRole("link", { name: "My library" }).click();
  await expect(page.getByRole("heading", { name: "Continue reading" })).toBeVisible();
  await expect(page.getByText("Last read: Side Story 3").first()).toBeVisible();

  // A recommendation appears, with its reason
  await expect(page.getByRole("heading", { name: "Recommended for you" })).toBeVisible();
  await expect(page.getByText("E2E Garden")).toBeVisible();
  await expect(page.getByText(/Matches your interest in Action/)).toBeVisible();

  // Log out, log back in, and the progress is still there
  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page.getByRole("navigation").getByRole("link", { name: "Log in" })).toBeVisible();
  await page.goto("/#/login");
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Log in" }).click();
  // Wait for the login to finish (the header changes) before navigating on.
  await page.getByRole("link", { name: "My library" }).click();
  await expect(page.getByText("Last read: Side Story 3").first()).toBeVisible();
});

test("a logged-out visitor can browse but is asked to log in for library actions", async ({
  page,
}) => {
  await page.goto("/#/");
  await expect(page.getByText("E2E Tower")).toBeVisible();
  await page.getByRole("link", { name: /E2E Tower/ }).click();
  await expect(page.getByText("to add this title to your library")).toBeVisible();
  await page.goto("/#/library");
  await expect(page.getByText("to see your library")).toBeVisible();
});

test("shows a clear message for an unknown title", async ({ page }) => {
  await page.goto("/#/title/44444444-4444-4444-8444-444444444444");
  await expect(page.getByText("Title not found.")).toBeVisible();
});
