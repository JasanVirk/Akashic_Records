import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f: string) => readFileSync(path.join(root, "dist", f), "utf8");
const build = (env: Record<string, string> = {}) =>
  execFileSync(process.execPath, ["build.mjs"], { cwd: root, env: { ...process.env, ...env }, stdio: "pipe" });

describe("built extension: permissions and privacy", () => {
  beforeAll(() => void build());

  it("asks for storage and the one API origin, nothing else", () => {
    const m = JSON.parse(read("manifest.json"));
    expect(m.manifest_version).toBe(3);
    expect(m.permissions).toEqual(["storage"]);
    expect(m.host_permissions).toEqual(["http://localhost:4000/*"]);
    expect(m.optional_permissions ?? []).toEqual([]);
    expect(m.optional_host_permissions ?? []).toEqual([]);
    expect(m.externally_connectable).toBeUndefined();
  });

  it("has one content script, only on the dummy site's chapter pages, and no broad access", () => {
    const text = read("manifest.json");
    const m = JSON.parse(text);
    expect(m.content_scripts).toEqual([
      { matches: ["http://localhost:4100/read/*"], js: ["content-dummy.js"], run_at: "document_idle", all_frames: false },
    ]);
    // The content script match is not a host permission, so it grants no network access there.
    expect(m.host_permissions).not.toContain("http://localhost:4100/*");
    expect(text).not.toMatch(/"tabs"|"history"|"activeTab"|"webRequest"|"cookies"|"scripting"|<all_urls>|\*:\/\/\*/);
    expect(m.content_security_policy.extension_pages).toBe("script-src 'self'; object-src 'self'");
  });

  it("the code never uses innerHTML, eval or a second network address", () => {
    for (const f of ["background.js", "popup.js", "content-dummy.js"]) {
      const js = read(f);
      expect(js, f).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function/);
      const urls = [...js.matchAll(/https?:\/\/[^\s"'`)]+/g)].map((m) => m[0]);
      for (const u of urls) expect(u, `${f}: ${u}`).toMatch(/^http:\/\/localhost:(4000|5173|4100)|^https?:\/\/www\.w3\.org/);
    }
  });

  it("the content script only reads and reports: no network calls, no storage, no page changes", () => {
    const js = read("content-dummy.js");
    expect(js).not.toMatch(/fetch\(|XMLHttpRequest|WebSocket|sendBeacon|chrome\.storage|localStorage|document\.cookie/);
    expect(js).not.toMatch(/innerText|innerHTML|appendChild|\.remove\(\)|\.click\(\)/);
    // Only the two headings are read.
    const selectors = [...js.matchAll(/data-role=\\?"([a-z-]+)/g)].map((m) => m[1]).sort();
    expect([...new Set(selectors)]).toEqual(["chapter-title", "series-title"]);
  });

  it("the API origin is configurable and must be a plain origin", () => {
    build({ AKASHIC_API_ORIGIN: "https://api.example.test" });
    expect(JSON.parse(read("manifest.json")).host_permissions).toEqual(["https://api.example.test/*"]);
    expect(() => build({ AKASHIC_API_ORIGIN: "https://*.example.test" })).toThrow();
    expect(() => build({ AKASHIC_API_ORIGIN: "http://localhost:4000/path" })).toThrow();
    build({ AKASHIC_DUMMY_ORIGIN: "http://localhost:4999" });
    expect(JSON.parse(read("manifest.json")).content_scripts[0].matches).toEqual(["http://localhost:4999/read/*"]);
    expect(() => build({ AKASHIC_DUMMY_ORIGIN: "http://*" })).toThrow();
    build(); // restore the default build
  });
});
