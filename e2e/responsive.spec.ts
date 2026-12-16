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

let titleId = "";

test.beforeAll(async () => {
  await prisma.user.deleteMany();
  await prisma.title.deleteMany();
  const t = await prisma.title.create({
    data: {
      mainTitle:
        "A Very Long Title That Might Overflow A Narrow Phone Screen If Not Wrapped Properly",
      synopsis: "Synopsis ".repeat(60),
      alternativeTitles: { create: [{ name: "Alias One" }, { name: "Alias Two" }] },
    },
  });
  titleId = t.id;
});
test.afterAll(async () => {
  await prisma.title.deleteMany();
  await prisma.$disconnect();
});

test.use({ viewport: { width: 375, height: 812 } });

// Mobile check: no page may scroll sideways on a 375px-wide phone.
for (const [name, hash] of [
  ["catalogue", "#/"],
  ["login", "#/login"],
  ["register", "#/register"],
  ["library (logged out)", "#/library"],
  ["suggest (logged out)", "#/suggest"],
  ["story finder", "#/story-finder"],
] as const) {
  test(`${name} fits a phone screen`, async ({ page }) => {
    await page.goto(`/${hash}`);
    await page.waitForLoadState("networkidle");
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
}

test("title detail fits a phone screen", async ({ page }) => {
  await page.goto(`/#/title/${titleId}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});
