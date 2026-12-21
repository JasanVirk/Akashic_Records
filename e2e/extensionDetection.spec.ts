import { PrismaClient } from "@prisma/client";
import { chromium, expect, test, type BrowserContext, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

// The real built extension in Edge, a real dummy reading site and the real API: detection on the
// dummy site, link and add prompts, confirmation for risky changes, and the fallbacks.

const prisma = new PrismaClient({
  datasources: {
    db: {
      url:
        process.env.TEST_DATABASE_URL ??
        "postgresql://akashic:akashic_dev_password@localhost:5432/akashic_test",
    },
  },
});

const EMAIL = "e2e-extension-detect@example.com";
const PASSWORD = "e2e-passphrase-12345";
const DUMMY = "http://localhost:4100";
const extDir = path.resolve("apps/extension");
let context: BrowserContext;
let userDataDir: string;
let extensionId: string;
const progressBodies: Record<string, unknown>[] = [];
const foreignRequests: string[] = [];

test.beforeAll(async () => {
  execFileSync(process.execPath, ["build.mjs"], { cwd: extDir, stdio: "pipe" });
  await prisma.user.deleteMany();
  await prisma.title.deleteMany();
  await prisma.title.create({ data: { mainTitle: "Tower of Ash" } });
  await prisma.title.create({ data: { mainTitle: "Ash Hunters" } });

  userDataDir = mkdtempSync(path.join(os.tmpdir(), "akashic-ext-det-"));
  context = await chromium.launchPersistentContext(userDataDir, {
    channel: process.env.E2E_BROWSER_CHANNEL ?? "msedge",
    headless: false,
    args: [
      "--headless=new",
      `--disable-extensions-except=${path.join(extDir, "dist")}`,
      `--load-extension=${path.join(extDir, "dist")}`,
    ],
  });
  context.on("request", (req) => {
    const url = req.url();
    if (url.startsWith("http://localhost:4000/api/extension/progress") && req.method() === "POST") {
      progressBodies.push(JSON.parse(req.postData() ?? "{}"));
    }
    if (!/^(http:\/\/localhost:(4000|4100|5173)\/|chrome-extension:|data:|about:)/.test(url)) foreignRequests.push(url);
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

async function tabIdOf(reader: Page): Promise<number> {
  await reader.bringToFront();
  const worker = context.serviceWorkers()[0]!;
  return worker.evaluate(async () => {
    const api = globalThis as unknown as {
      chrome: { tabs: { query(q: object): Promise<{ id: number }[]> } };
    };
    const [tab] = await api.chrome.tabs.query({ active: true, currentWindow: true });
    return tab!.id;
  });
}

/** Opens the popup for the reading tab. The page report is sent shortly after load, so retry. */
async function popupFor(reader: Page, expected: string | RegExp): Promise<Page> {
  const tabId = await tabIdOf(reader);
  const popup = await context.newPage();
  await expect(async () => {
    await popup.goto(`chrome-extension://${extensionId}/popup.html?tabId=${tabId}`);
    await expect(popup.getByText(expected).first()).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 15_000 });
  return popup;
}

const entry = async (userId: string) =>
  prisma.userLibraryEntry.findFirst({ where: { userId }, select: { status: true, lastReadChapterLabel: true } });

test("reading on the dummy site: link, add, record, confirm, and every fallback", async () => {
  // --- account and connection ---
  const site = await context.newPage();
  await site.goto("http://localhost:5173/#/register");
  await site.getByLabel("Display name").fill("Detect User");
  await site.getByLabel("Email").fill(EMAIL);
  await site.getByLabel("Password").fill(PASSWORD);
  await site.getByRole("button", { name: "Create account" }).click();
  await expect(site.getByRole("navigation").getByRole("link", { name: "My library" })).toBeVisible();
  const user = await prisma.user.findUniqueOrThrow({ where: { email: EMAIL } });
  await site.getByRole("navigation").getByRole("link", { name: "Extensions" }).click();
  await site.getByRole("button", { name: "Create a connection code" }).click();
  const code = (await site.locator(".code").innerText()).trim();
  const setup = await context.newPage();
  await setup.goto(`chrome-extension://${extensionId}/popup.html`);
  await setup.getByLabel("Connection code").fill(code);
  await setup.getByRole("button", { name: "Connect" }).click();
  await expect(setup.getByText("Connected as Detect User")).toBeVisible();
  await setup.close();

  const reader = await context.newPage();

  // --- 1. unknown title: asks which title it is, then whether to add it; nothing happens before ---
  await reader.goto(`${DUMMY}/read/tower-of-ash/chapter-3?scenario=normal`);
  let popup = await popupFor(reader, "Which title is this?");
  expect(await prisma.extensionTitleLink.count()).toBe(0);
  expect(await entry(user.id)).toBeNull();
  await popup.getByRole("button", { name: "Search" }).click();
  await popup.getByRole("listitem").filter({ hasText: "Tower of Ash" }).getByRole("button", { name: "Link" }).click();
  await expect(popup.getByText("Add to your library?")).toBeVisible();
  expect(await prisma.extensionTitleLink.count()).toBe(1);
  expect(await entry(user.id)).toBeNull(); // linked, still not added
  await popup.getByLabel("Status").selectOption("PLAN_TO_READ");
  await popup.getByRole("button", { name: "Add and record" }).click();
  await expect(popup.getByText("Progress saved")).toBeVisible();
  expect(await entry(user.id)).toEqual({ status: "PLAN_TO_READ", lastReadChapterLabel: "Chapter 3" });
  // Optional prompt: nothing changes until the button is clicked.
  await expect(popup.getByText("marked Plan to read")).toBeVisible();
  expect((await entry(user.id))?.status).toBe("PLAN_TO_READ");
  await popup.getByRole("button", { name: "Switch to Reading" }).click();
  await expect(popup.getByText("marked Plan to read")).toBeHidden();
  expect((await entry(user.id))?.status).toBe("READING");
  await popup.close();

  // --- 2. next chapter is recorded automatically; status is left alone ---
  await reader.goto(`${DUMMY}/read/tower-of-ash/chapter-4?scenario=normal`);
  popup = await popupFor(reader, "Progress saved");
  expect(await entry(user.id)).toEqual({ status: "READING", lastReadChapterLabel: "Chapter 4" });
  await popup.close();

  // --- 3. the same chapter again changes nothing ---
  await reader.goto(`${DUMMY}/read/tower-of-ash/chapter-4?scenario=normal`);
  popup = await popupFor(reader, "Already up to date");
  await popup.close();

  // --- 4. a jump of more than 5 asks first ---
  await reader.goto(`${DUMMY}/read/tower-of-ash/chapter-14?scenario=normal`);
  popup = await popupFor(reader, "Confirm this change");
  await expect(popup.getByText("jump of more than 5 chapters")).toBeVisible();
  expect((await entry(user.id))?.lastReadChapterLabel).toBe("Chapter 4");
  await popup.getByRole("button", { name: "Update to Chapter 14" }).click();
  await expect(popup.getByText("Progress saved")).toBeVisible();
  expect((await entry(user.id))?.lastReadChapterLabel).toBe("Chapter 14");
  await popup.close();

  // --- 5. going backwards asks; declining leaves progress alone ---
  await reader.goto(`${DUMMY}/read/tower-of-ash/chapter-2?scenario=normal`);
  popup = await popupFor(reader, "Confirm this change");
  await expect(popup.getByText("earlier than the progress you have saved")).toBeVisible();
  await popup.getByRole("button", { name: "Not now" }).click();
  expect((await entry(user.id))?.lastReadChapterLabel).toBe("Chapter 14");
  await popup.close();

  // --- 6. decimal chapter, a small step forward: recorded automatically ---
  await reader.goto(`${DUMMY}/read/tower-of-ash/chapter-14-5?scenario=decimal`);
  popup = await popupFor(reader, "Progress saved");
  expect((await entry(user.id))?.lastReadChapterLabel).toBe("Chapter 14.5");
  await popup.close();

  // --- 7. special chapter cannot be compared: asks ---
  await reader.goto(`${DUMMY}/read/tower-of-ash/side-story-3?scenario=special`);
  popup = await popupFor(reader, "Confirm this change");
  await expect(popup.getByText("cannot tell whether")).toBeVisible();
  await popup.getByRole("button", { name: "Not now" }).click();
  expect((await entry(user.id))?.lastReadChapterLabel).toBe("Chapter 14.5");
  await popup.close();

  // --- 8. ambiguous page: asks which chapter, sends nothing, links nothing ---
  const before = progressBodies.length;
  await reader.goto(`${DUMMY}/read/ash/chapter-12?scenario=ambiguous`);
  popup = await popupFor(reader, "Which chapter are you on?");
  await expect(popup.getByRole("button", { name: "Chapter 13" })).toBeVisible();
  await expect(popup.getByRole("button", { name: "12", exact: true })).toBeVisible();
  expect(progressBodies.length).toBe(before);
  expect(await prisma.extensionTitleLink.count()).toBe(1);
  // Choosing one still has to go through linking: the title "Ash" is not linked.
  await popup.getByRole("button", { name: "Chapter 13" }).click();
  await expect(popup.getByText("Which title is this?")).toBeVisible();
  await popup.getByRole("button", { name: "Not now" }).click();
  expect(await prisma.extensionTitleLink.count()).toBe(1);
  expect(await prisma.userLibraryEntry.count({ where: { userId: user.id } })).toBe(1);
  await popup.close();

  // --- 9. no usable metadata and a broken layout: says so, changes nothing, manual still works ---
  for (const url of [
    `${DUMMY}/read/tower-of-ash/c-48201?scenario=unknown`,
    `${DUMMY}/read/tower-of-ash/chapter-15?scenario=broken-layout`,
  ]) {
    await reader.goto(url);
    popup = await popupFor(reader, "Could not read this page");
    expect((await entry(user.id))?.lastReadChapterLabel).toBe("Chapter 14.5");
    await popup.close();
  }
  popup = await popupFor(reader, "Could not read this page");
  await popup.getByLabel("Chapter for Tower of Ash").fill("Chapter 15");
  await popup.getByRole("button", { name: "Save" }).click();
  await expect(popup.getByText("Saved: Chapter 15")).toBeVisible();
  expect((await entry(user.id))?.lastReadChapterLabel).toBe("Chapter 15");
  await popup.close();

  // --- privacy: only the key and chapter label were ever sent, and nothing left the allowed hosts ---
  expect(progressBodies.length).toBeGreaterThan(0);
  for (const b of progressBodies) {
    expect(Object.keys(b).every((k) => ["source", "sourceTitleKey", "chapterLabel", "confirm"].includes(k))).toBe(true);
    expect(b.source).toBe("dummy-reader");
  }
  expect(foreignRequests).toEqual([]);
});
