import type { ContinueEntry } from "./api.js";
import type { ContinueReply, EntryReply, Message, Reply, StateReply } from "./messages.js";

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

  const list = await send<ContinueReply>({ type: "CONTINUE" });
  if (!list.ok) {
    if (list.error.code === "DISCONNECTED") return connectView(list.error.message);
    return show(header, errorLine(list.error.message));
  }
  show(
    header,
    h("p", { class: "muted" }, `Connected as ${state.displayName ?? "you"}`),
    list.results.length === 0
      ? h("p", {}, "Nothing here yet. Mark titles as reading on the website and they appear here.")
      : h("ul", {}, ...list.results.map(entryView)),
  );
}

void mainView();
