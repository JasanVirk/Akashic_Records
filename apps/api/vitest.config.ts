import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Integration tests run against a SEPARATE database (akashic_test), never the dev database.
export default defineConfig({
  // Use the shared package's source so tests do not depend on a prior build of it.
  resolve: {
    alias: {
      "@akashic/shared": fileURLToPath(
        new URL("../../packages/shared/src/index.ts", import.meta.url),
      ),
    },
  },
  test: {
    env: {
      NODE_ENV: "test",
      DATABASE_URL:
        process.env.TEST_DATABASE_URL ??
        "postgresql://akashic:akashic_dev_password@localhost:5432/akashic_test",
      SESSION_SECRET: "test-secret-0123456789abcdef",
    },
    fileParallelism: false,
    hookTimeout: 30000,
  },
});
