import { PrismaClient } from "@prisma/client";
import { chromium, expect, test, type BrowserContext } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

// Loads the REAL built extension into Edge (Chromium) and drives it against the real API.

const prisma = new PrismaClient({
  datasources: {
    db: {
      url:
        process.env.TEST_DATABASE_URL ??
        "postgresql://akashic:akashic_dev_password@localhost:5432/akashic_test",
    },
  },
});

const EMAIL = "e2e-extension-core@example.com";
const PASSWORD = "e2e-passphrase-12345";
const extDir = path.resolve("apps/extension");
let context: BrowserContext;
let userDataDir: string;
let extensionId: string;

test.beforeAll(async () => {
  execFileSync(process.execPath, ["build.mjs"], { cwd: extDir, stdio: "pipe" });
  await prisma.user.deleteMany();
  await prisma.title.deleteMany();
  await prisma.title.create({ data: { mainTitle: "Extension Tower" } });
  await prisma.title.create({ data: { mainTitle: "Extension Garden" } });

  userDataDir = mkdtempSync(path.join(os.tmpdir(), "akashic-ext-"));
  context = await chromium.launchPersistentContext(userDataDir, {
    channel: process.env.E2E_BROWSER_CHANNEL ?? "msedge",
    // Extensions need the "new" headless mode; no window opens.
    headless: false,
    args: [
      "--headless=new",
      `--disable-extensions-except=${path.join(extDir, "dist")}`,
      `--load-extension=${path.join(extDir, "dist")}`,
    ],
  });
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  extensionId = new URL(worker.url()).host;
});

test.afterAll(async () => {
  await context?.close();
  if (userDataDir) rmSync(userDataDir, { recursive: true, force: true });
  await prisma.user.deleteMany();
  await prisma.title.deleteMany();
  await prisma.$disconnect();
});

test("connect with a code, see Continue Reading, update a chapter by hand, get disconnected", async () => {
  const site = await context.newPage();
  await site.goto("http://localhost:5173/#/register");
  await site.getByLabel("Display name").fill("Extension User");
  await site.getByLabel("Email").fill(EMAIL);
  await site.getByLabel("Password").fill(PASSWORD);
  await site.getByRole("button", { name: "Create account" }).click();
  await expect(site.getByRole("navigation").getByRole("link", { name: "My library" })).toBeVisible();

  // Something to continue reading.
  const user = await prisma.user.findUniqueOrThrow({ where: { email: EMAIL } });
  const tower = await prisma.title.findFirstOrThrow({ where: { mainTitle: "Extension Tower" } });
  await prisma.userLibraryEntry.create({
    data: { userId: user.id, titleId: tower.id, status: "READING", lastReadChapterLabel: "12", lastReadChapterSortValue: 12 },
  });

  await site.getByRole("navigation").getByRole("link", { name: "Extensions" }).click();
  await site.getByRole("button", { name: "Create a connection code" }).click();
  const code = (await site.locator(".code").innerText()).trim();

  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  await expect(popup.getByText("Not connected.")).toBeVisible();

  // A wrong code is refused with a clear message.
  await popup.getByLabel("Connection code").fill("AAAA-AAAA-AAAA");
  await popup.getByRole("button", { name: "Connect" }).click();
  await expect(popup.getByRole("alert")).toContainText("invalid, expired or already used");

  await popup.getByLabel("Connection code").fill(code);
  await popup.getByRole("button", { name: "Connect" }).click();
  await expect(popup.getByText("Connected as Extension User")).toBeVisible();
  await expect(popup.getByText("Extension Tower")).toBeVisible();
  await expect(popup.getByText("Last read: 12")).toBeVisible();

  // Manual fallback.
  await popup.getByLabel("Chapter for Extension Tower").fill("Side Story 3");
  await popup.getByRole("button", { name: "Save" }).click();
  await expect(popup.getByText("Saved: Side Story 3")).toBeVisible();
  const entry = await prisma.userLibraryEntry.findFirstOrThrow({ where: { userId: user.id } });
  expect(entry).toMatchObject({ lastReadChapterLabel: "Side Story 3", lastReadChapterSortValue: null });

  // The connection survives closing and reopening the popup.
  await popup.reload();
  await expect(popup.getByText("Connected as Extension User")).toBeVisible();

  // Revoking on the website disconnects the extension on its next request.
  await site.reload();
  await site.getByRole("button", { name: /Disconnect/ }).click();
  await popup.getByRole("button", { name: "Refresh" }).click();
  await expect(popup.getByRole("alert")).toContainText("no longer connected");
  await expect(popup.getByText("Not connected.")).toBeVisible();

  // Connect again, then disconnect from the popup: the server revokes the device too.
  await site.getByRole("button", { name: "Create a connection code" }).click();
  const code2 = (await site.locator(".code").innerText()).trim();
  await popup.getByLabel("Connection code").fill(code2);
  await popup.getByRole("button", { name: "Connect" }).click();
  await expect(popup.getByText("Connected as Extension User")).toBeVisible();
  await popup.getByRole("button", { name: "Disconnect" }).click();
  await expect(popup.getByText("Not connected.")).toBeVisible();
  const devices = await prisma.deviceToken.findMany({ where: { userId: user.id } });
  expect(devices.every((d) => d.revokedAt !== null)).toBe(true);
});
