import type { ContinueEntry } from "./api.js";

// Messages from the popup to the background service worker, which owns the token and the API.

export type Message =
  | { type: "STATE" }
  | { type: "CONNECT"; code: string; label: string }
  | { type: "CONTINUE" }
  | { type: "MANUAL_PROGRESS"; titleId: string; progress: string }
  | { type: "DISCONNECT" };

export interface FailureBody {
  code: string;
  message: string;
}
export type Reply<T = object> = ({ ok: true } & T) | { ok: false; error: FailureBody };

export type StateReply = Reply<{ connected: boolean; displayName: string | null }>;
export type ContinueReply = Reply<{ results: ContinueEntry[] }>;
export type EntryReply = Reply<{ entry: ContinueEntry }>;

const str = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;

/** Messages arrive from outside the type system, so the shape is checked before use. */
export function parseMessage(raw: unknown): Message | null {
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
    default:
      return null;
  }
}
