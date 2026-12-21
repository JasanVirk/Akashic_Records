import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api } from "../api";
import { useAuth } from "../auth";

interface Row {
  id: string;
  mainTitle: string;
  formatType: string;
  publicationStatus: string;
  hasSynopsis: boolean;
  sources: string[];
  verifiedFields: number;
  openConflicts: number;
}
interface Field {
  field: string;
  value: string | null;
  status: string;
  provider: string | null;
  verifiedAt: string | null;
  conflict: { value: unknown; provider: string | null; at: string } | null;
}
interface Detail {
  id: string;
  alternativeTitles: { name: string; language: string | null }[];
  libraryEntries: number;
  sources: { provider: string; externalId: string; externalUrl: string; lastSyncedAt: string | null }[];
  fields: Field[];
}

const FORMATS = ["MANHWA", "WEBTOON", "MANGA", "MANHUA", "OTHER", "UNKNOWN"];
const STATUSES = ["ONGOING", "COMPLETED", "HIATUS", "CANCELLED", "UNKNOWN"];
const ENUMS: Record<string, string[]> = { formatType: FORMATS, publicationStatus: STATUSES };

function FieldEditor({
  titleId,
  f,
  onChange,
}: {
  titleId: string;
  f: Field;
  onChange: (d: Detail) => void;
}) {
  const [value, setValue] = useState(f.value ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function call(path: string, method: string, body: object) {
    setBusy(true);
    setError(null);
    try {
      onChange(await api<Detail>(`/admin/catalogue/${titleId}${path}`, { method, body }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  }

  const options = ENUMS[f.field];
  const long = f.field === "synopsis";
  return (
    <li className="card library-box wide">
      <strong>{f.field}</strong>
      <span className="muted">
        {f.status === "MANUALLY_VERIFIED"
          ? "Verified by an admin; provider syncs will not overwrite it"
          : `From ${f.provider ?? "an unknown source"}`}
      </span>
      {options ? (
        <select aria-label={f.field} value={value} onChange={(e) => setValue(e.target.value)}>
          {options.map((o) => (
            <option key={o}>{o}</option>
          ))}
        </select>
      ) : long ? (
        <textarea aria-label={f.field} rows={5} value={value} onChange={(e) => setValue(e.target.value)} />
      ) : (
        <input aria-label={f.field} value={value} onChange={(e) => setValue(e.target.value)} />
      )}
      <div className="progress">
        <button
          type="button"
          disabled={busy || value === (f.value ?? "") || value.trim() === ""}
          onClick={() => void call("", "PATCH", { field: f.field, value })}
        >
          Save and mark verified
        </button>
      </div>
      {f.conflict && (
        <div role="alert">
          <p>
            {f.conflict.provider ?? "A provider"} reported a different value after this was
            verified:
          </p>
          <blockquote>{String(f.conflict.value)}</blockquote>
          <div className="progress">
            <button
              type="button"
              disabled={busy}
              onClick={() => void call("/resolve-conflict", "POST", { field: f.field, resolution: "keep" })}
            >
              Keep the verified value
            </button>
            <button
              type="button"
              className="danger"
              disabled={busy}
              onClick={() => void call("/resolve-conflict", "POST", { field: f.field, resolution: "accept" })}
            >
              Use the provider's value
            </button>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </li>
  );
}

function TitleEditor({ id, onClose }: { id: string; onClose: () => void }) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<Detail>(`/admin/catalogue/${id}`)
      .then(setDetail)
      .catch((e: Error) => setError(e.message));
  }, [id]);

  if (error) return <p role="alert" className="error">{error}</p>;
  if (!detail) return <p aria-busy="true">Loading…</p>;
  return (
    <section aria-label="Edit title">
      <p>
        <button type="button" onClick={onClose}>
          Back to the list
        </button>{" "}
        <a href={`#/title/${id}`}>View public page</a>
      </p>
      <p className="muted">
        {detail.libraryEntries} library {detail.libraryEntries === 1 ? "entry" : "entries"} ·
        Sources:{" "}
        {detail.sources.length === 0
          ? "none (created by hand)"
          : detail.sources.map((s) => (
              <span key={s.provider}>
                <a href={s.externalUrl} target="_blank" rel="noreferrer noopener">
                  {s.provider}
                </a>{" "}
                {s.lastSyncedAt ? `synced ${new Date(s.lastSyncedAt).toLocaleDateString()}` : "never synced"}{" "}
              </span>
            ))}
      </p>
      <ul className="stack">
        {detail.fields.map((f) => (
          <FieldEditor key={f.field + f.status + String(f.value)} titleId={id} f={f} onChange={setDetail} />
        ))}
      </ul>
    </section>
  );
}

export function AdminCataloguePage() {
  const { user, loading } = useAuth();
  const [q, setQ] = useState("");
  const [conflicts, setConflicts] = useState(false);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ total: number; totalPages: number; results: Row[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    const params = new URLSearchParams({ page: String(page) });
    if (q.trim()) params.set("q", q.trim());
    if (conflicts) params.set("conflicts", "true");
    try {
      setData(await api(`/admin/catalogue?${params}`));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    }
  }, [q, conflicts, page]);

  useEffect(() => {
    if (user?.role === "ADMIN" && !editing) void load();
  }, [load, user, editing]);

  if (loading) return <p aria-busy="true">Loading…</p>;
  if (user?.role !== "ADMIN") {
    return <p className="error" role="alert">Administrator access required.</p>;
  }

  return (
    <>
      <h1>Catalogue</h1>
      {editing ? (
        <TitleEditor id={editing} onClose={() => setEditing(null)} />
      ) : (
        <>
          <p className="muted">
            Correct a title's details. Anything you save is marked verified, and later provider
            syncs keep your value and show theirs here as a conflict for you to settle.
          </p>
          <form
            className="filters"
            role="search"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              setPage(1);
              void load();
            }}
          >
            <input aria-label="Search titles" placeholder="Search by title" value={q} onChange={(e) => setQ(e.target.value)} />
            <label>
              <input
                type="checkbox"
                checked={conflicts}
                onChange={(e) => {
                  setConflicts(e.target.checked);
                  setPage(1);
                }}
              />{" "}
              Only titles with open conflicts
            </label>
            <button type="submit">Search</button>
          </form>
          {error && <p role="alert" className="error">{error}</p>}
          {data && (
            <>
              <p role="status">{data.total} titles</p>
              <table className="plain">
                <thead>
                  <tr>
                    <th>Title</th>
                    <th>Format</th>
                    <th>Sources</th>
                    <th>Verified fields</th>
                    <th>Conflicts</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {data.results.map((r) => (
                    <tr key={r.id}>
                      <td>
                        {r.mainTitle}
                        {!r.hasSynopsis && <span className="muted"> (no synopsis)</span>}
                      </td>
                      <td>{r.formatType.toLowerCase()}</td>
                      <td>{r.sources.length ? r.sources.join(", ") : "none"}</td>
                      <td>{r.verifiedFields}</td>
                      <td>{r.openConflicts > 0 ? <strong>{r.openConflicts}</strong> : 0}</td>
                      <td>
                        <button type="button" onClick={() => setEditing(r.id)} aria-label={`Edit ${r.mainTitle}`}>
                          Edit
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="progress">
                <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                  Previous
                </button>
                <span>
                  Page {page} of {Math.max(1, data.totalPages)}
                </span>
                <button type="button" disabled={page >= data.totalPages} onClick={() => setPage(page + 1)}>
                  Next
                </button>
              </p>
            </>
          )}
        </>
      )}
    </>
  );
}
