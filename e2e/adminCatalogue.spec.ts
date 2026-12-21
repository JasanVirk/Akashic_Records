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

const EMAIL = "e2e-admin-catalogue@example.com";
const PASSWORD = "e2e-passphrase-12345";

test.beforeAll(async () => {
  await prisma.user.deleteMany();
  await prisma.title.deleteMany();
  await prisma.title.create({ data: { mainTitle: "Catalogue Tower", synopsis: "Old synopsis." } });
});
test.afterAll(async () => {
  await prisma.user.deleteMany();
  await prisma.title.deleteMany();
  await prisma.$disconnect();
});

test("a normal user is refused; an admin can correct a field and it becomes verified", async ({
  page,
}) => {
  await page.goto("/#/register");
  await page.getByLabel("Display name").fill("Catalogue Admin");
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();

  await expect(page.getByRole("navigation").getByRole("link", { name: "My library" })).toBeVisible();
  await page.evaluate(() => (location.hash = "#/admin/catalogue"));
  await expect(page.getByRole("alert")).toContainText("Administrator access required");

  await prisma.user.update({ where: { email: EMAIL }, data: { role: "ADMIN" } });
  await page.reload();
  await page.getByLabel("Search titles").fill("catalogue tower");
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("button", { name: "Edit Catalogue Tower" }).click();

  await page.getByLabel("synopsis").fill("A corrected synopsis.");
  await page
    .getByRole("listitem")
    .filter({ has: page.getByLabel("synopsis") })
    .getByRole("button", { name: "Save and mark verified" })
    .click();
  await expect(page.getByText("Verified by an admin")).toBeVisible();

  const t = await prisma.title.findFirstOrThrow({ include: { fieldStates: true } });
  expect(t.synopsis).toBe("A corrected synopsis.");
  expect(t.fieldStates.find((s) => s.fieldName === "synopsis")?.status).toBe("MANUALLY_VERIFIED");
});
