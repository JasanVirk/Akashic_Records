import { defineConfig } from "vitest/config";

// Integration tests run against a SEPARATE database (akashic_test), never the dev database.
export default defineConfig({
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
