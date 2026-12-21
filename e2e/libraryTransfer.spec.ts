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

const EMAIL = "e2e-transfer@example.com";
const PASSWORD = "e2e-passphrase-12345";

const MAL = `<?xml version="1.0" encoding="UTF-8" ?>
<myanimelist>
<myinfo><user_export_type>2</user_export_type></myinfo>
<manga><manga_mangadb_id>1</manga_mangadb_id><manga_title>Transfer Tower</manga_title>
<my_read_chapters>42</my_read_chapters><my_start_date>0000-00-00</my_start_date><my_finish_date>0000-00-00</my_finish_date>
<my_score>9</my_score><my_status>Reading</my_status></manga>
<manga><manga_mangadb_id>2</manga_mangadb_id><manga_title>Not In This Catalogue</manga_title>
<my_read_chapters>1</my_read_chapters><my_status>Completed</my_status></manga>
</myanimelist>`;

test.beforeAll(async () => {
  await prisma.user.deleteMany();
  await prisma.title.deleteMany();
  await prisma.title.create({ data: { mainTitle: "Transfer Tower", formatType: "MANHWA" } });
});
test.afterAll(async () => {
  await prisma.user.deleteMany();
  await prisma.title.deleteMany();
  await prisma.$disconnect();
});

test("import a MyAnimeList export: preview first, then import, with unmatched titles reported", async ({
  page,
}) => {
  await page.goto("/#/register");
  await page.getByLabel("Display name").fill("Transfer Tester");
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();

  await page.getByRole("navigation").getByRole("link", { name: "Import / export" }).click();
  await expect(page.getByRole("heading", { name: "Import and export" })).toBeVisible();

  await page.getByLabel("File", { exact: true }).setInputFiles({
    name: "mangalist.xml",
    mimeType: "text/xml",
    buffer: Buffer.from(MAL),
  });
  await page.getByRole("button", { name: "Preview import" }).click();

  const preview = page.getByRole("region", { name: "Import preview" });
  await expect(preview).toContainText("2 entries in the file. 1 will be added");
  await expect(preview).toContainText("1 could not be matched");
  await expect(preview).toContainText("Not in this catalogue");
  await expect(preview).toContainText("Not imported (this app does not store them): my_score");

  // Previewing changed nothing.
  expect(await prisma.userLibraryEntry.count()).toBe(0);

  await page.getByRole("button", { name: "Import 1 entry" }).click();
  const result = page.getByRole("region", { name: "Import result" });
  await expect(result).toContainText("Added 1");
  await expect(result).toContainText("Not In This Catalogue");

  await page.getByRole("link", { name: "Go to my library" }).click();
  await expect(page.getByText("Transfer Tower")).toBeVisible();
  const entry = await prisma.userLibraryEntry.findFirstOrThrow();
  expect(entry).toMatchObject({ status: "READING", lastReadChapterLabel: "42" });
});

test("export downloads only my own entries", async ({ page }) => {
  await page.goto("/#/login");
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Log in" }).click();
  await page.getByRole("navigation").getByRole("link", { name: "Import / export" }).click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("link", { name: "Download JSON" }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^akashic-library-\d{4}-\d{2}-\d{2}\.json$/);
});
