/* global process, console */
// Bundles the extension into dist/ so it can be loaded unpacked in Chrome or Edge
// (chrome://extensions or edge://extensions, "Load unpacked", choose apps/extension/dist).
//
// AKASHIC_API_ORIGIN picks the one server the extension may talk to. It becomes both the only
// host permission and the API address inside the code.
import { build } from "esbuild";
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(root, "dist");
const origin = (process.env.AKASHIC_API_ORIGIN ?? "http://localhost:4000").replace(/\/+$/, "");
if (!/^https?:\/\/[^/*\s]+$/.test(origin)) {
  throw new Error(`AKASHIC_API_ORIGIN must be a plain origin such as http://localhost:4000, got "${origin}"`);
}

const dummyOrigin = (process.env.AKASHIC_DUMMY_ORIGIN ?? "http://localhost:4100").replace(/\/+$/, "");
if (!/^https?:\/\/[^/*\s]+$/.test(dummyOrigin)) {
  throw new Error(`AKASHIC_DUMMY_ORIGIN must be a plain origin such as http://localhost:4100, got "${dummyOrigin}"`);
}
const webOrigin = (process.env.AKASHIC_WEB_ORIGIN ?? "http://localhost:5173").replace(/\/+$/, "");
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

const common = {
  bundle: true,
  target: "es2022",
  sourcemap: false,
  logLevel: "warning",
  define: { __API_ORIGIN__: JSON.stringify(origin), __WEB_ORIGIN__: JSON.stringify(webOrigin), __DUMMY_ORIGIN__: JSON.stringify(dummyOrigin) },
};
await build({ ...common, entryPoints: [path.join(root, "src/background.ts")], outfile: path.join(dist, "background.js"), format: "esm" });
await build({ ...common, entryPoints: [path.join(root, "src/popup.ts")], outfile: path.join(dist, "popup.js"), format: "iife" });
await build({ ...common, entryPoints: [path.join(root, "src/content-dummy.ts")], outfile: path.join(dist, "content-dummy.js"), format: "iife" });
cpSync(path.join(root, "static"), dist, { recursive: true });

// Minimal permissions: local storage, and the API origin. Nothing else. The one content script
// runs only on the dummy reading site's chapter pages (it grants no network access to that site).
const manifest = {
  manifest_version: 3,
  name: "Akashic Records Companion",
  version: "0.1.0",
  description: "Shows your Continue Reading list and records reading progress to Akashic Records.",
  permissions: ["storage"],
  host_permissions: [`${origin}/*`],
  content_scripts: [
    { matches: [`${dummyOrigin}/read/*`], js: ["content-dummy.js"], run_at: "document_idle", all_frames: false },
  ],
  background: { service_worker: "background.js", type: "module" },
  action: { default_popup: "popup.html", default_title: "Akashic Records" },
  content_security_policy: { extension_pages: "script-src 'self'; object-src 'self'" },
};
writeFileSync(path.join(dist, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(`Built extension in ${dist} (API origin ${origin})`);
