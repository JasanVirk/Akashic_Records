import { config as loadEnv } from "dotenv";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { z } from "zod";

// Load the repo-root .env. Variables already set (e.g. by the test runner) win.
loadEnv({ path: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../.env") });

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  WEB_ORIGIN: z.string().url().default("http://localhost:5173"),
  DATABASE_URL: z.string().min(1),
  SESSION_SECRET: z.string().min(16),
  PROVIDER_USER_AGENT: z.string().min(5).default("AkashicRecords/0.1"),
  MAL_CLIENT_ID: z.string().optional(),
  // "local" runs the embedding model inside the API; "off" uses keyword + filters only.
  STORY_FINDER_EMBEDDINGS: z.enum(["local", "off"]).default("local"),
  SESSION_TTL_DAYS: z.coerce.number().int().positive().default(7),
});

export const config = schema.parse(process.env);
