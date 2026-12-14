// Manual check of the live MangaDex response shape. Read-only, 2 requests, not part of CI.
// Usage: npm run provider:smoke -w @akashic/api -- "solo leveling"
import { config } from "../src/config.js";
import { ProviderHttpClient } from "../src/providers/http.js";
import { MangaDexAdapter } from "../src/providers/mangadex.js";

const query = process.argv[2] ?? "solo leveling";
const adapter = new MangaDexAdapter(
  new ProviderHttpClient({ userAgent: config.PROVIDER_USER_AGENT, minIntervalMs: 300 }),
);
const results = await adapter.searchTitles(query, { limit: 3 });
console.log(`search "${query}": ${results.length} result(s)`);
const first = results[0];
if (first) {
  const full = await adapter.getTitle(first.externalId);
  console.log(JSON.stringify({ ...full, synopsis: full.synopsis?.slice(0, 80) }, null, 2));
}
