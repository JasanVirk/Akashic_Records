import { useEffect, useState, type FormEvent } from "react";
import { api, CORRECTABLE_FIELDS, type Suggestion } from "../api";
import { useAuth } from "../auth";

const ENUM_HINT: Record<string, string> = {
  formatType: "One of: MANHWA, WEBTOON, MANGA, MANHUA, OTHER",
  publicationStatus: "One of: ONGOING, COMPLETED, HIATUS, CANCELLED",
};

// Shown on a title page: propose a correction. Nothing changes until an admin approves it.
export function CorrectionForm({ titleId }: { titleId: string }) {
  const { user } = useAuth();
  const [field, setField] = useState<string>("synopsis");
  const [value, setValue] = useState("");
  const [reason, setReason] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  if (!user) return null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setMsg(null);
    try {
      await api("/title-suggestions", {
        method: "POST",
        body: {
          type: "METADATA_CORRECTION",
          titleId,
          suggestedData: { field, value },
          ...(reason.trim() ? { reason } : {}),
        },
      });
      setValue("");
      setReason("");
      setMsg({
        ok: true,
        text: "Thanks! An admin will review your suggestion. The page won't change until it's approved.",
      });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : "Something went wrong" });
    }
  }

  return (
    <details className="card library-box">
      <summary>Suggest a correction</summary>
      <form onSubmit={submit} className="form-inner">
        <label>
          Field
          <select value={field} onChange={(e) => setField(e.target.value)}>
            {CORRECTABLE_FIELDS.map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Correct value
          <textarea
            value={value}
            onChange={(e) => setValue(e.target.value)}
            required
            maxLength={5000}
            rows={3}
          />
          {ENUM_HINT[field] && <small>{ENUM_HINT[field]}</small>}
        </label>
        <label>
          Why? (optional)
          <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} />
        </label>
        <button type="submit">Send suggestion</button>
        {msg && (
          <p role={msg.ok ? "status" : "alert"} className={msg.ok ? "muted" : "error"}>
            {msg.text}
          </p>
        )}
      </form>
    </details>
  );
}

const STATUS_TEXT = {
  PENDING: "Waiting for review",
  APPROVED: "Approved",
  REJECTED: "Not accepted",
} as const;

export function SuggestPage() {
  const { user, loading } = useAuth();
  const [mainTitle, setMainTitle] = useState("");
  const [alts, setAlts] = useState("");
  const [format, setFormat] = useState("");
  const [synopsis, setSynopsis] = useState("");
  const [reason, setReason] = useState("");
  const [mine, setMine] = useState<Suggestion[] | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = () =>
    api<{ results: Suggestion[] }>("/title-suggestions/mine")
      .then((r) => setMine(r.results))
      .catch(() => setMine([]));
  useEffect(() => {
    if (user) void load();
  }, [user]);

  if (loading) return <p aria-busy="true">Loading…</p>;
  if (!user)
    return (
      <p>
        <a href="#/login">Log in</a> to suggest a missing title.
      </p>
    );

  async function submit(e: FormEvent) {
    e.preventDefault();
    setMsg(null);
    const altList = alts
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
    try {
      await api("/title-suggestions", {
        method: "POST",
        body: {
          type: "MISSING_TITLE",
          suggestedData: {
            mainTitle,
            ...(altList.length ? { alternativeTitles: altList } : {}),
            ...(format ? { formatType: format } : {}),
            ...(synopsis.trim() ? { synopsis } : {}),
          },
          ...(reason.trim() ? { reason } : {}),
        },
      });
      setMainTitle("");
      setAlts("");
      setFormat("");
      setSynopsis("");
      setReason("");
      setMsg({
        ok: true,
        text: "Thanks! An admin will review it before it appears in the catalogue.",
      });
      await load();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : "Something went wrong" });
    }
  }

  return (
    <>
      <h1>Suggest a missing title</h1>
      <form className="card form" onSubmit={submit}>
        <label>
          Title
          <input
            value={mainTitle}
            onChange={(e) => setMainTitle(e.target.value)}
            required
            maxLength={200}
          />
        </label>
        <label>
          Other names (one per line)
          <textarea value={alts} onChange={(e) => setAlts(e.target.value)} rows={3} />
        </label>
        <label>
          Format
          <select value={format} onChange={(e) => setFormat(e.target.value)}>
            <option value="">Not sure</option>
            {["MANHWA", "WEBTOON", "MANGA", "MANHUA", "OTHER"].map((f) => (
              <option key={f}>{f}</option>
            ))}
          </select>
        </label>
        <label>
          Synopsis (optional)
          <textarea
            value={synopsis}
            onChange={(e) => setSynopsis(e.target.value)}
            rows={3}
            maxLength={5000}
          />
        </label>
        <label>
          Why? (optional)
          <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} />
        </label>
        <button type="submit">Send suggestion</button>
        {msg && (
          <p role={msg.ok ? "status" : "alert"} className={msg.ok ? "muted" : "error"}>
            {msg.text}
          </p>
        )}
      </form>

      <h2>My suggestions</h2>
      {!mine && <p aria-busy="true">Loading…</p>}
      {mine && mine.length === 0 && <p className="muted">You haven't sent any suggestions yet.</p>}
      {mine && mine.length > 0 && (
        <ul>
          {mine.map((s) => (
            <li key={s.id}>
              {s.type === "MISSING_TITLE"
                ? `New title: ${String(s.suggestedData.mainTitle ?? "")}`
                : `Correction (${String(s.suggestedData.field ?? "")})`}
              {" — "}
              {STATUS_TEXT[s.reviewStatus]}
              {s.decisionReason && <span className="muted"> ({s.decisionReason})</span>}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
