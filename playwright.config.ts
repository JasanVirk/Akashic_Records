import { defineConfig } from "@playwright/test";

// End-to-end tests run the real API and web app against the SEPARATE akashic_test database,
// never the development database. Ports must be free: existing servers are never reused, so a
// dev server pointed at the dev database cannot be hit by accident.
const TEST_DB =
  process.env.TEST_DATABASE_URL ??
  "postgresql://akashic:akashic_dev_password@localhost:5432/akashic_test";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: "http://localhost:5173",
    // Uses the Microsoft Edge already installed on Windows, so no browser download is needed.
    channel: process.env.E2E_BROWSER_CHANNEL ?? "msedge",
    trace: "retain-on-failure",
  },
  webServer: [
    {
      command: "npx tsx apps/api/src/server.ts",
      url: "http://localhost:4000/api/health",
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        NODE_ENV: "test",
        PORT: "4000",
        DATABASE_URL: TEST_DB,
        SESSION_SECRET: "e2e-secret-0123456789abcdef",
        WEB_ORIGIN: "http://localhost:5173",
        // Keyword + filter search only, so tests never download or run the embedding model.
        STORY_FINDER_EMBEDDINGS: "off",
      },
    },
    {
      // The dummy reading site used to test the browser extension (placeholder pages only).
      command: "npm run start -w @akashic/dummy-reader",
      url: "http://localhost:4100/",
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: "npm run dev -w @akashic/web",
      url: "http://localhost:5173",
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
