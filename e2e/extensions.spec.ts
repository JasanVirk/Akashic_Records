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

const EMAIL = "e2e-extensions@example.com";
const PASSWORD = "e2e-passphrase-12345";

test.beforeAll(async () => {
  await prisma.user.deleteMany();
});
test.afterAll(async () => {
  await prisma.user.deleteMany();
  await prisma.$disconnect();
});

test("create a connection code, connect a device with it, then disconnect it", async ({
  page,
  request,
}) => {
  await page.goto("/#/register");
  await page.getByLabel("Display name").fill("Extension Tester");
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();

  await page.getByRole("navigation").getByRole("link", { name: "Extensions" }).click();
  await expect(page.getByRole("heading", { name: "Connected extensions" })).toBeVisible();
  await expect(page.getByText("No extension is connected.")).toBeVisible();

  await page.getByRole("button", { name: "Create a connection code" }).click();
  const code = (await page.locator(".code").innerText()).trim();
  expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);

  // What the extension will do: exchange the code directly with the API.
  const res = await request.post("http://localhost:4000/api/extension/connect", {
    data: { code, label: "Test Edge" },
  });
  expect(res.status()).toBe(201);
  const { token } = (await res.json()) as { token: string };
  const me = await request.get("http://localhost:4000/api/extension/me", {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(me.status()).toBe(200);

  await page.reload();
  await expect(page.getByRole("cell", { name: "Test Edge", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Disconnect Test Edge" }).click();
  await expect(page.getByRole("cell", { name: "revoked" })).toBeVisible();

  const after = await request.get("http://localhost:4000/api/extension/me", {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(after.status()).toBe(401);
});
