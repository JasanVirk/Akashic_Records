import { PrismaClient } from "@prisma/client";
import { chromium, expect, test, type BrowserContext, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

// Privacy and safety checks on the real built extension in Edge: what it stores, what it sends,
// what it does (and does not do) to pages, and how it behaves when disconnected or revoked.

const prisma = new PrismaClient({
  datasources: {
    db: {
      url:
        process.env.TEST_DATABASE_URL ??
        "postgresql://akashic:akashic_dev_password@localhost:5432/akashic_test",
    },
  },
});

const EMAIL = "e2e-extension-privacy@example.com";
const PASSWORD = "e2e-passphrase-12345";
const DUMMY = "http://localhost:4100";
const extDir = path.resolve("apps/extension");
let context: BrowserContext;
let userDataDir: string;
let extensionId: string;
const apiCalls: string[] = [];

test.beforeAll(async () => {
  execFileSync(process.execPath, ["build.mjs"], { cwd: extDir, stdio: "pipe" });
  await prisma.user.deleteMany();
  await prisma.title.deleteMany();
  const tower = await prisma.title.create({ data: { mainTitle: "Privacy Tower" } });
  userDataDir = mkdtempSync(path.join(os.tmpdir(), "akashic-ext-priv-"));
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
    if (req.url().startsWith("http://localhost:4000/api/extension/")) {
      apiCalls.push(`${req.method()} ${new URL(req.url()).pathname}`);
    }
  });
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  extensionId = new URL(worker.url()).host;
  test.info().annotations.push({ type: "title", description: tower.id });
});

test.afterAll(async () => {
  await context?.close();
  if (userDataDir) rmSync(userDataDir, { recursive: true, force: true });
  await prisma.user.deleteMany();
  await prisma.title.deleteMany();
  await prisma.$disconnect();
});

async function tabIdOf(page: Page): Promise<number> {
  await page.bringToFront();
  return context.serviceWorkers()[0]!.evaluate(async () => {
    const api = globalThis as unknown as { chrome: { tabs: { query(q: object): Promise<{ id: number }[]> } } };
    const [tab] = await api.chrome.tabs.query({ active: true, currentWindow: true });
    return tab!.id;
  });
}

const stored = () =>
  context.serviceWorkers()[0]!.evaluate(async () => {
    const api = globalThis as unknown as {
      chrome: { storage: { local: { get(k: null): Promise<object> }; session: { get(k: null): Promise<object> } } };
    };
    return { local: await api.chrome.storage.local.get(null), session: await api.chrome.storage.session.get(null) } as {
      local: Record<string, unknown>;
      session: Record<string, unknown>;
    };
  });

test("nothing is sent or stored while disconnected, and other pages are never touched", async () => {
  const reader = await context.newPage();
  await reader.goto(`${DUMMY}/read/tower-of-ash/chapter-3?scenario=normal`);
  await reader.waitForTimeout(1500); // the content script has run by now
  expect(apiCalls).toEqual([]);
  const s = await stored();
  expect(s.local).toEqual({});
  // Only a note that this tab needs a connection; no page content.
  expect(Object.values(s.session)).toEqual([{ kind: "NOT_CONNECTED" }]);

  // Pages outside /read/ and other sites do not run the content script at all.
  await reader.goto(`${DUMMY}/series/tower-of-ash?scenario=normal`);
  await reader.goto("http://localhost:5173/");
  await reader.waitForTimeout(500);
  expect(apiCalls).toEqual([]);
  expect((await stored()).session).toEqual(s.session); // nothing new was recorded
  await reader.close();
});

test("when connected: storage holds only what is needed, the page is untouched, and the page cannot reach the extension", async () => {
  const site = await context.newPage();
  await site.goto("http://localhost:5173/#/register");
  await site.getByLabel("Display name").fill("Privacy User");
  await site.getByLabel("Email").fill(EMAIL);
  await site.getByLabel("Password").fill(PASSWORD);
  await site.getByRole("button", { name: "Create account" }).click();
  await expect(site.getByRole("navigation").getByRole("link", { name: "My library" })).toBeVisible();
  const user = await prisma.user.findUniqueOrThrow({ where: { email: EMAIL } });
  const tower = await prisma.title.findFirstOrThrow({ where: { mainTitle: "Privacy Tower" } });
  await prisma.userLibraryEntry.create({
    data: { userId: user.id, titleId: tower.id, status: "READING", lastReadChapterLabel: "Chapter 2", lastReadChapterSortValue: 2 },
  });
  await prisma.extensionTitleLink.create({ data: { userId: user.id, source: "dummy-reader", sourceTitleKey: "tower-of-ash", titleId: tower.id } });
  await site.getByRole("navigation").getByRole("link", { name: "Extensions" }).click();
  await site.getByRole("button", { name: "Create a connection code" }).click();
  const code = (await site.locator(".code").innerText()).trim();
  const setup = await context.newPage();
  await setup.goto(`chrome-extension://${extensionId}/popup.html`);
  await setup.getByLabel("Connection code").fill(code);
  await setup.getByRole("button", { name: "Connect" }).click();
  await expect(setup.getByText("Connected as Privacy User")).toBeVisible();
  await setup.close();

  const reader = await context.newPage();
  const url = `${DUMMY}/read/tower-of-ash/chapter-3?scenario=normal`;
  await reader.goto(url);
  await expect.poll(async () => (await prisma.userLibraryEntry.findFirstOrThrow({ where: { userId: user.id } })).lastReadChapterLabel).toBe("Chapter 3");

  // The extension did not alter the page: the live DOM equals the served HTML (ignoring spacing).
  const norm = (h: string) => h.replace(/\s+/g, " ").replace(/> </g, "><").trim();
  const served = norm(await (await reader.request.get(url)).text());
  const live = norm(await reader.evaluate(() => "<!DOCTYPE html>" + document.documentElement.outerHTML));
  expect(live.replace(/^<!DOCTYPE html>/i, "")).toBe(served.replace(/^<!DOCTYPE html>/i, ""));

  // The page itself sees no extension API and no token.
  expect(await reader.evaluate(() => typeof (window as unknown as { chrome?: { storage?: unknown } }).chrome?.storage)).toBe("undefined");
  expect(await reader.evaluate(() => JSON.stringify(Object.keys(localStorage)) + document.cookie)).toBe("[]");

  // What the extension stores: the token and name locally; per-tab question state in session only.
  const s = await stored();
  expect(Object.keys(s.local).sort()).toEqual(["displayName", "token"]);
  for (const v of Object.values(s.session)) {
    expect(JSON.stringify(v)).not.toMatch(/http|akd_|<|localhost/);
  }

  // Requests the extension made were only the documented ones.
  for (const c of apiCalls) expect(c).toMatch(/^(POST \/api\/extension\/(connect|progress)|GET \/api\/extension\/(me|continue))$/);
  await reader.close();
});

test("a revoked device is told so while reading and stops recording", async () => {
  const user = await prisma.user.findUniqueOrThrow({ where: { email: EMAIL } });
  await prisma.deviceToken.updateMany({ where: { userId: user.id }, data: { revokedAt: new Date() } });
  const reader = await context.newPage();
  await reader.goto(`${DUMMY}/read/tower-of-ash/chapter-4?scenario=normal`);
  await expect.poll(async () => (await stored()).local).toEqual({}); // the dead token is forgotten
  const entry = await prisma.userLibraryEntry.findFirstOrThrow({ where: { userId: user.id } });
  expect(entry.lastReadChapterLabel).toBe("Chapter 3"); // unchanged

  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html?tabId=${await tabIdOf(reader)}`);
  await expect(popup.getByText("Not connected.")).toBeVisible();
});
