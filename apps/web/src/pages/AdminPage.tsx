import { useCallback, useEffect, useState } from "react";
import { api, type AdminSuggestion } from "../api";
import { useAuth } from "../auth";

function Card({ s, onDone }: { s: AdminSuggestion; onDone: () => void }) {
  const original =
    s.type === "MISSING_TITLE"
      ? String(s.suggestedData.mainTitle ?? "")
      : String(s.suggestedData.value ?? "");
  const [value, setValue] = useState(original);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [dupes, setDupes] = useState<{ id: string; mainTitle: string }[] | null>(null);

  async function decide(decision: "APPROVE" | "REJECT", createNew = false) {
    setError(null);
    const body: Record<string, unknown> = {
      decision,
      ...(note.trim() ? { decisionReason: note } : {}),
    };
    if (decision === "APPROVE") {
      if (createNew) body.createNew = true;
      if (value !== original) {
        body.correctedData =
          s.type === "MISSING_TITLE"
            ? { ...s.suggestedData, mainTitle: value }
            : { field: s.suggestedData.field, value };
      }
    }
    try {
      await api(`/admin/title-suggestions/${s.id}`, { method: "PATCH", body });
      onDone();
    } catch (e) {
      const err = e as Error & { details?: { id: string; mainTitle: string }[]; code?: string };
      if (err.message.includes("already exists")) {
        setDupes([]);
      }
      setError(err.message);
    }
  }

  return (
    <li className="card library-box">
      <strong>
        {s.type === "MISSING_TITLE"
          ? "Missing title"
          : `Correction: ${String(s.suggestedData.field)}`}
      </strong>
      <span className="muted">
        from {s.submittedBy.displayName}
        {s.title && (
          <>
            {" "}
            on <a href={`#/title/${s.title.id}`}>{s.title.mainTitle}</a>
          </>
        )}
      </span>
      {s.reason && <p>Reason: {s.reason}</p>}
      {s.type === "MISSING_TITLE" && (
        <p className="muted">
          {s.suggestedData.formatType ? `Format ${String(s.suggestedData.formatType)}. ` : ""}
          {s.suggestedData.synopsis ? String(s.suggestedData.synopsis) : ""}
        </p>
      )}
      <label>
        {s.type === "MISSING_TITLE" ? "Title to create" : "Value to apply"} (edit to correct)
        <textarea value={value} onChange={(e) => setValue(e.target.value)} rows={2} />
      </label>
      <label>
        Note to submitter (optional)
        <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
      </label>
      <div className="progress">
        <button onClick={() => void decide("APPROVE")}>Approve and apply</button>
        <button className="danger" onClick={() => void decide("REJECT")}>
          Reject
        </button>
        {dupes && <button onClick={() => void decide("APPROVE", true)}>Create anyway</button>}
      </div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </li>
  );
}

export function AdminPage() {
  const { user, loading } = useAuth();
  const [items, setItems] = useState<AdminSuggestion[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api<{ results: AdminSuggestion[] }>("/admin/title-suggestions?status=PENDING&pageSize=50")
      .then((r) => setItems(r.results))
      .catch((e: Error) => setError(e.message));
  }, []);
  useEffect(() => {
    if (user?.role === "ADMIN") load();
  }, [user, load]);

  if (loading) return <p aria-busy="true">Loading…</p>;
  if (user?.role !== "ADMIN")
    return (
      <p className="error" role="alert">
        Administrator access required.
      </p>
    );

  return (
    <>
      <h1>Pending suggestions</h1>
      <p className="muted">
        Nothing here changes the catalogue until you approve it. Approved fields are marked as
        manually verified.
      </p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {!items && !error && <p aria-busy="true">Loading…</p>}
      {items && items.length === 0 && <p className="muted">No pending suggestions.</p>}
      {items && items.length > 0 && (
        <ul className="stack">
          {items.map((s) => (
            <Card key={s.id} s={s} onDone={load} />
          ))}
        </ul>
      )}
    </>
  );
}
