import type { IncomingMessage, ServerResponse } from "node:http";
import { renderChapter, renderHome, renderSeries } from "./pages.js";
import { findSeries, isScenario, SCENARIOS, type Scenario } from "./scenarios.js";

// Request handler for the dummy reading site. GET only, no cookies, no scripts, no state: the
// scenario travels in the URL (?scenario=), so every page is reproducible from its address.

const HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  // No scripts at all; inline styles only.
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
};

function send(res: ServerResponse, status: number, body: string) {
  res.writeHead(status, HEADERS);
  res.end(body);
}

export function handle(req: IncomingMessage, res: ServerResponse) {
  if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, "Method not allowed");
  const url = new URL(req.url ?? "/", "http://localhost");
  const asked = url.searchParams.get("scenario") ?? "normal";
  if (!isScenario(asked)) {
    return send(res, 400, `Unknown scenario. Use one of: ${SCENARIOS.join(", ")}`);
  }
  const scenario: Scenario = asked;

  if (url.pathname === "/healthz") return send(res, 200, "ok");
  if (url.pathname === "/") return send(res, 200, renderHome(scenario));

  const series = /^\/series\/([a-z0-9-]+)$/.exec(url.pathname);
  if (series) {
    const s = findSeries(series[1]!);
    return s ? send(res, 200, renderSeries(s, scenario)) : send(res, 404, "Not found");
  }
  const chapter = /^\/read\/([a-z0-9-]+)\/([a-z0-9-]+)$/.exec(url.pathname);
  if (chapter) {
    const s = findSeries(chapter[1]!);
    const page = s ? renderChapter(s, chapter[2]!, scenario) : null;
    return page ? send(res, 200, page) : send(res, 404, "Not found");
  }
  return send(res, 404, "Not found");
}
