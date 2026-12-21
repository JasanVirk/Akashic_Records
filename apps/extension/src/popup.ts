import type { ContinueEntry } from "./api.js";
import {
  LIBRARY_STATUSES,
  type ContinueReply,
  type EntryReply,
  type PageReply,
  type Pending,
  type PopupMessage as Message,
  type Reply,
  type SearchReply,
  type StateReply,
} from "./messages.js";

// Popup UI. All text is set with textContent (never innerHTML), so a title can never inject markup.

type Attrs = Record<string, string | boolean | undefined>;
function h(tag: string, attrs: Attrs = {}, ...children: (Node | string)[]): HTMLElement {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (v === true) el.setAttribute(k, "");
    else el.setAttribute(k, v);
  }
  for (const c of children) el.append(c);
  return el;
}

const send = <T extends Reply>(m: Message) => chrome.runtime.sendMessage(m) as Promise<T>;
const root = document.getElementById("app")!;
const show = (...nodes: Node[]) => root.replaceChildren(...nodes);
const browserLabel = () => (/Edg\//.test(navigator.userAgent) ? "Edge extension" : "Chrome extension");

function errorLine(message: string | null): HTMLElement {
  const p = h("p", { class: "error", role: "alert" }, message ?? "");
  p.hidden = !message;
  return p;
}

function connectView(message: string | null = null) {
  const input = h("input", {
    id: "code",
    name: "code",
    autocomplete: "off",
    spellcheck: "false",
    placeholder: "XXXX-XXXX-XXXX",
    required: true,
  }) as HTMLInputElement;
  const button = h("button", { type: "submit" }, "Connect") as HTMLButtonElement;
  const err = errorLine(message);
  const form = h(
    "form",
    {},
    h("label", { for: "code" }, "Connection code", input),
    button,
  );
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    button.disabled = true;
    err.hidden = true;
    const r = await send<StateReply>({ type: "CONNECT", code: input.value, label: browserLabel() });
    if (r.ok) return void (await mainView());
    err.textContent = r.error.message;
    err.hidden = false;
    button.disabled = false;
  });
  const help = h("a", { href: `${__WEB_ORIGIN__}/#/extensions`, target: "_blank", rel: "noreferrer noopener" }, "Extensions page");
  show(
    h("h1", {}, "Akashic Records"),
    h("p", {}, "Not connected. On the website open the ", help, ", create a connection code and paste it here."),
    form,
    err,
  );
  input.focus();
}

function entryView(entry: ContinueEntry): HTMLElement {
  const input = h("input", {
    "aria-label": `Chapter for ${entry.mainTitle}`,
    placeholder: "Chapter",
    maxlength: "100",
    value: entry.lastReadChapterLabel ?? undefined,
  }) as HTMLInputElement;
  const button = h("button", { type: "submit" }, "Save") as HTMLButtonElement;
  const note = h("p", { class: "muted", role: "status" }, "");
  const form = h("form", {}, input, button);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    button.disabled = true;
    note.className = "muted";
    note.textContent = "Saving…";
    const r = await send<EntryReply>({ type: "MANUAL_PROGRESS", titleId: entry.titleId, progress: input.value });
    if (r.ok) {
      note.textContent = `Saved: ${r.entry.lastReadChapterLabel ?? ""}`;
      last.textContent = lastRead(r.entry.lastReadChapterLabel);
    } else if (r.error.code === "DISCONNECTED") {
      return void connectView(r.error.message);
    } else {
      note.className = "error";
      note.textContent = r.error.message;
    }
    button.disabled = false;
  });
  const last = h("span", { class: "muted" }, lastRead(entry.lastReadChapterLabel));
  return h("li", {}, h("strong", {}, entry.mainTitle), last, h("div", { class: "row" }, form), note);
}
const lastRead = (label: string | null) => (label ? `Last read: ${label}` : "No progress recorded yet");

// ---- the page the user is reading ----

/** The tab to ask about: the active tab, or ?tabId=N (used by tests that open this page in a tab). */
async function currentTabId(): Promise<number | null> {
  const fromUrl = Number(new URLSearchParams(location.search).get("tabId"));
  if (Number.isSafeInteger(fromUrl) && fromUrl > 0) return fromUrl;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []);
  return tab?.id ?? null;
}

const STATUS_LABELS: Record<string, string> = {
  READING: "Reading",
  PLAN_TO_READ: "Plan to read",
  ON_HOLD: "On hold",
  COMPLETED: "Completed",
  DROPPED: "Dropped",
};
const REASONS = {
  JUMP: "That is a jump of more than 5 chapters.",
  BACKWARD: "That is earlier than the progress you have saved.",
  NOT_COMPARABLE: "I cannot tell whether that is ahead of or behind your saved progress.",
} as const;

function pagePanel(tabId: number, pending: Pending): HTMLElement {
  const note = errorLine(null);
  const panel = h("section", { class: "page", "aria-label": "This page" });
  const apply = async (m: Message, button?: HTMLButtonElement) => {
    if (button) button.disabled = true;
    note.hidden = true;
    const r = await send<PageReply>(m);
    if (r.ok) return void renderPage(tabId, r.pending, panel);
    if (r.error.code === "DISCONNECTED") return void connectView(r.error.message);
    note.textContent = r.error.message;
    note.hidden = false;
    if (button) button.disabled = false;
  };
  const dismiss = () => {
    const b = h("button", { type: "button" }, "Not now") as HTMLButtonElement;
    b.addEventListener("click", () => void apply({ type: "DISMISS", tabId }, b));
    return b;
  };
  const btn = (text: string, onClick: (b: HTMLButtonElement) => void) => {
    const b = h("button", { type: "button" }, text) as HTMLButtonElement;
    b.addEventListener("click", () => onClick(b));
    return b;
  };

  switch (pending.kind) {
    case "RECORDED":
      panel.append(
        h("h2", {}, pending.result === "APPLIED" ? "Progress saved" : "Already up to date"),
        h("p", {}, `${pending.title.mainTitle}: ${pending.chapter}`),
        pending.result === "APPLIED" && pending.previous ? h("p", { class: "muted" }, `Was: ${pending.previous}`) : "",
      );
      if (pending.status === "PLAN_TO_READ") {
        panel.append(
          h("p", {}, "This title is marked Plan to read. Switch it to Reading?"),
          btn("Switch to Reading", (b) => void apply({ type: "START_READING", tabId }, b)),
        );
      }
      break;
    case "NEEDS_LINK": {
      const q = h("input", { "aria-label": "Search the catalogue", value: pending.ctx.seriesTitle, maxlength: "100" }) as HTMLInputElement;
      const results = h("ul", { "aria-label": "Catalogue matches" });
      const search = async () => {
        results.replaceChildren(h("li", {}, "Searching…"));
        const r = await send<SearchReply>({ type: "SEARCH_TITLES", q: q.value });
        if (!r.ok) {
          if (r.error.code === "DISCONNECTED") return void connectView(r.error.message);
          return void results.replaceChildren(h("li", { class: "error" }, r.error.message));
        }
        results.replaceChildren(
          ...(r.results.length === 0
            ? [h("li", {}, "No titles found. Try a different spelling.")]
            : r.results.map((t) =>
                h(
                  "li",
                  {},
                  h("strong", {}, t.mainTitle),
                  t.inLibrary ? h("span", { class: "muted" }, "In your library") : "",
                  btn("Link", (b) => void apply({ type: "LINK", tabId, titleId: t.id }, b)),
                ),
              )),
        );
      };
      const form = h("form", {}, q, h("button", { type: "submit" }, "Search"));
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        void search();
      });
      panel.append(
        h("h2", {}, "Which title is this?"),
        h("p", {}, `"${pending.ctx.seriesTitle}" on this site is not linked to a title yet. Pick the matching title and I will remember it.`),
        form,
        results,
        dismiss(),
      );
      break;
    }
    case "NEEDS_ADD": {
      const select = h("select", { "aria-label": "Status" }, ...LIBRARY_STATUSES.map((v) => h("option", { value: v }, STATUS_LABELS[v] ?? v))) as HTMLSelectElement;
      select.value = "READING";
      panel.append(
        h("h2", {}, "Add to your library?"),
        h("p", {}, `${pending.title.mainTitle} is not in your library. Add it and record ${pending.ctx.chapter ?? "this chapter"}?`),
        select,
        btn("Add and record", (b) => void apply({ type: "ADD_TO_LIBRARY", tabId, status: select.value as (typeof LIBRARY_STATUSES)[number] }, b)),
        dismiss(),
      );
      break;
    }
    case "NEEDS_CONFIRMATION":
      panel.append(
        h("h2", {}, "Confirm this change"),
        h("p", {}, `${pending.title.mainTitle}: ${pending.current ?? "no progress saved"} → ${pending.incoming}`),
        h("p", {}, REASONS[pending.reason]),
        btn(`Update to ${pending.incoming}`, (b) => void apply({ type: "CONFIRM", tabId }, b)),
        dismiss(),
      );
      break;
    case "AMBIGUOUS":
      panel.append(
        h("h2", {}, "Which chapter are you on?"),
        h("p", {}, "The page address and its heading do not agree, so I will not guess."),
        ...(pending.ctx.candidates ?? []).map((c) => btn(c, (b) => void apply({ type: "CHOOSE_CHAPTER", tabId, chapter: c }, b))),
        dismiss(),
      );
      break;
    case "UNRECOGNISED":
      panel.append(
        h("h2", {}, "Could not read this page"),
        h("p", {}, pending.reason),
        h("p", { class: "muted" }, "You can still update your chapter by hand in the list below."),
      );
      break;
    case "NOT_CONNECTED":
      panel.append(h("p", {}, "Connect the extension to record progress from this page."));
      break;
    case "ERROR":
      panel.append(h("h2", {}, "Could not record progress"), h("p", { class: "error" }, pending.message));
      break;
  }
  panel.append(note);
  return panel;
}

function renderPage(tabId: number, pending: Pending | null, into?: HTMLElement): HTMLElement {
  const next = pending ? pagePanel(tabId, pending) : h("section", { class: "page", hidden: true });
  into?.replaceWith(next);
  return next;
}

async function mainView() {
  const state = await send<StateReply>({ type: "STATE" });
  if (!state.ok || !state.connected) return connectView();

  const refresh = h("button", { type: "button" }, "Refresh");
  const disconnect = h("button", { type: "button" }, "Disconnect");
  refresh.addEventListener("click", () => void mainView());
  disconnect.addEventListener("click", async () => {
    await send({ type: "DISCONNECT" });
    connectView();
  });
  const header = h(
    "div",
    { class: "row" },
    h("h1", {}, "Continue Reading"),
    h("span", {}, refresh, " ", disconnect),
  );
  show(header, h("p", { class: "muted" }, `Connected as ${state.displayName ?? "you"}`), h("p", { "aria-busy": "true" }, "Loading…"));

  const tabId = await currentTabId();
  const pageReply = tabId === null ? null : await send<PageReply>({ type: "PAGE", tabId });
  const pagePending = pageReply && pageReply.ok ? pageReply.pending : null;

  const list = await send<ContinueReply>({ type: "CONTINUE" });
  if (!list.ok) {
    if (list.error.code === "DISCONNECTED") return connectView(list.error.message);
    return show(header, errorLine(list.error.message));
  }
  show(
    header,
    h("p", { class: "muted" }, `Connected as ${state.displayName ?? "you"}`),
    ...(tabId !== null && pagePending ? [renderPage(tabId, pagePending)] : []),
    list.results.length === 0
      ? h("p", {}, "Nothing here yet. Mark titles as reading on the website and they appear here.")
      : h("ul", {}, ...list.results.map(entryView)),
  );
}

void mainView();
