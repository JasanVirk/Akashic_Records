import type { Detection } from "./adapter.js";
import type { ContinueEntry, TitleSuggestion } from "./api.js";

// Two kinds of sender talk to the service worker, and each may send only its own messages:
//   - the popup (an extension page, no tab): PopupMessage
//   - a content script on a supported reading site (has a tab): PageMessage

export type PopupMessage =
  | { type: "STATE" }
  | { type: "CONNECT"; code: string; label: string }
  | { type: "CONTINUE" }
  | { type: "MANUAL_PROGRESS"; titleId: string; progress: string }
  | { type: "DISCONNECT" }
  | { type: "PAGE"; tabId: number }
  | { type: "SEARCH_TITLES"; q: string }
  | { type: "LINK"; tabId: number; titleId: string }
  | { type: "ADD_TO_LIBRARY"; tabId: number; status: LibraryStatus }
  | { type: "CONFIRM"; tabId: number }
  | { type: "CHOOSE_CHAPTER"; tabId: number; chapter: string }
  | { type: "DISMISS"; tabId: number }
  | { type: "START_READING"; tabId: number };

export type PageMessage = { type: "PAGE_READ"; adapter: string; detection: Detection };
export type Message = PopupMessage;

export const LIBRARY_STATUSES = ["READING", "PLAN_TO_READ", "ON_HOLD", "COMPLETED", "DROPPED"] as const;
export type LibraryStatus = (typeof LIBRARY_STATUSES)[number];

export type ConfirmReason = "JUMP" | "BACKWARD" | "NOT_COMPARABLE";

/** What the page the user is on needs, kept per tab until it is dealt with. */
export interface PageContext {
  seriesKey: string;
  seriesTitle: string;
  /** The chapter to record, or null while the user still has to choose one. */
  chapter: string | null;
  candidates?: string[];
}
export interface TitleRef {
  id: string;
  mainTitle: string;
}
export type Pending =
  | { kind: "RECORDED"; result: "APPLIED" | "NO_CHANGE"; title: TitleRef; chapter: string; previous: string | null; status: string | null }
  | { kind: "NEEDS_LINK"; ctx: PageContext }
  | { kind: "NEEDS_ADD"; ctx: PageContext; title: TitleRef }
  | { kind: "NEEDS_CONFIRMATION"; ctx: PageContext; reason: ConfirmReason; title: TitleRef; current: string | null; incoming: string }
  | { kind: "AMBIGUOUS"; ctx: PageContext }
  | { kind: "UNRECOGNISED"; reason: string }
  | { kind: "NOT_CONNECTED" }
  | { kind: "ERROR"; message: string };

export interface FailureBody {
  code: string;
  message: string;
}
export type Reply<T = object> = ({ ok: true } & T) | { ok: false; error: FailureBody };

export type StateReply = Reply<{ connected: boolean; displayName: string | null }>;
export type ContinueReply = Reply<{ results: ContinueEntry[] }>;
export type EntryReply = Reply<{ entry: ContinueEntry }>;
export type PageReply = Reply<{ pending: Pending | null }>;
export type SearchReply = Reply<{ results: TitleSuggestion[] }>;

const str = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;
const tab = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;

/** Messages arrive from outside the type system, so the shape is checked before use. */
export function parsePopupMessage(raw: unknown): PopupMessage | null {
  if (typeof raw !== "object" || raw === null) return null;
  const m = raw as Record<string, unknown>;
  switch (m.type) {
    case "STATE":
    case "CONTINUE":
    case "DISCONNECT":
      return { type: m.type };
    case "CONNECT":
      return str(m.code, 40) && str(m.label, 60) ? { type: "CONNECT", code: m.code, label: m.label } : null;
    case "MANUAL_PROGRESS":
      return str(m.titleId, 64) && str(m.progress, 200)
        ? { type: "MANUAL_PROGRESS", titleId: m.titleId, progress: m.progress }
        : null;
    case "PAGE":
    case "CONFIRM":
    case "DISMISS":
    case "START_READING":
      return tab(m.tabId) ? { type: m.type, tabId: m.tabId } : null;
    case "SEARCH_TITLES":
      return str(m.q, 100) ? { type: "SEARCH_TITLES", q: m.q } : null;
    case "LINK":
      return tab(m.tabId) && str(m.titleId, 64) ? { type: "LINK", tabId: m.tabId, titleId: m.titleId } : null;
    case "ADD_TO_LIBRARY":
      return tab(m.tabId) && (LIBRARY_STATUSES as readonly unknown[]).includes(m.status)
        ? { type: "ADD_TO_LIBRARY", tabId: m.tabId, status: m.status as LibraryStatus }
        : null;
    case "CHOOSE_CHAPTER":
      return tab(m.tabId) && str(m.chapter, 200) ? { type: "CHOOSE_CHAPTER", tabId: m.tabId, chapter: m.chapter } : null;
    default:
      return null;
  }
}
export const parseMessage = parsePopupMessage;

/** A page report is rebuilt field by field, so nothing unexpected from a page gets through. */
export function parsePageMessage(raw: unknown): PageMessage | null {
  if (typeof raw !== "object" || raw === null) return null;
  const m = raw as Record<string, unknown>;
  if (m.type !== "PAGE_READ" || !str(m.adapter, 40)) return null;
  const d = m.detection as Record<string, unknown> | null;
  if (typeof d !== "object" || d === null) return null;
  if (d.kind === "UNRECOGNISED") {
    return str(d.reason, 200) ? { type: "PAGE_READ", adapter: m.adapter, detection: { kind: "UNRECOGNISED", reason: d.reason } } : null;
  }
  if (!str(d.seriesKey, 100) || !d.seriesKey || !str(d.seriesTitle, 200)) return null;
  if (d.kind === "CHAPTER") {
    return str(d.chapter, 200) && d.chapter
      ? { type: "PAGE_READ", adapter: m.adapter, detection: { kind: "CHAPTER", seriesKey: d.seriesKey, seriesTitle: d.seriesTitle, chapter: d.chapter } }
      : null;
  }
  if (d.kind === "AMBIGUOUS") {
    const c = d.candidates;
    if (!Array.isArray(c) || c.length < 1 || c.length > 4 || !c.every((x) => str(x, 200) && x)) return null;
    return { type: "PAGE_READ", adapter: m.adapter, detection: { kind: "AMBIGUOUS", seriesKey: d.seriesKey, seriesTitle: d.seriesTitle, candidates: c as string[] } };
  }
  return null;
}
