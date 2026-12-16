import { createApp } from "./app.js";
import { config } from "./config.js";
import { prisma } from "./db.js";
import { ProviderHttpClient } from "./providers/http.js";
import { TransformersEmbedder } from "./storyFinder/embedder.js";
import { MalAdapter } from "./providers/mal.js";
import { MangaDexAdapter } from "./providers/mangadex.js";
import type { ProviderAdapters } from "./routes/adminProviders.js";

const providers: ProviderAdapters = {
  // MangaDex allows ~5 req/s per IP; stay well under it.
  MANGADEX: new MangaDexAdapter(
    new ProviderHttpClient({ userAgent: config.PROVIDER_USER_AGENT, minIntervalMs: 300 }),
  ),
};
// MAL is only enabled once the owner has registered and accepted its agreement (docs/data-sources.md).
if (config.MAL_CLIENT_ID) {
  providers.MYANIMELIST = new MalAdapter(
    new ProviderHttpClient({
      userAgent: config.PROVIDER_USER_AGENT,
      minIntervalMs: 1000,
      headers: { "X-MAL-CLIENT-ID": config.MAL_CLIENT_ID },
    }),
  );
}

createApp({
  prisma,
  providers,
  storyFinder: {
    embedder: config.STORY_FINDER_EMBEDDINGS === "local" ? new TransformersEmbedder() : undefined,
  },
}).listen(config.PORT, () => {
  console.log(`API listening on port ${config.PORT}`);
});
