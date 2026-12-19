import { useState, type FormEvent } from "react";
import { api, ApiError, type ImportOutcome, type ProviderResult, type ReindexResult } from "../api";
import { useAuth } from "../auth";

type Row =
  | { kind: "idle" }
  | { kind: "busy" }
  | { kind: "done"; status: "CREATED" | "UPDATED"; titleId: string }
  | { kind: "ambiguous"; candidates: { id: string; mainTitle: string }[] }
  | { kind: "error"; message: string };

function ResultCard({ r }: { r: ProviderResult }) {
  const [state, setState] = useState<Row>(
    r.existingTitleId
      ? { kind: "done", status: "UPDATED", titleId: r.existingTitleId }
      : { kind: "idle" },
  );
  const already = r.existingTitleId !== null;

  async function run(body: { linkToTitleId?: string; createNew?: boolean }) {
    setState({ kind: "busy" });
    try {
      const out = await api<ImportOutcome>("/admin/providers/mangadex/import", {
        method: "POST",
        body: { externalId: r.externalId, ...body },
      });
      if (out.status === "AMBIGUOUS") setState({ kind: "ambiguous", candidates: out.candidates });
      else setState({ kind: "done", status: out.status, titleId: out.titleId });
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        const data = e.data as ImportOutcome | undefined;
        if (data?.status === "AMBIGUOUS") {
          setState({ kind: "ambiguous", candidates: data.candidates });
          return;
        }
      }
      setState({ kind: "error", message: e instanceof Error ? e.message : "Import failed" });
    }
  }

  const aliases = r.altTitles.slice(0, 3).map((a) => a.name);
  return (
    <li className="card library-box">
      <strong>{r.mainTitle}</strong>
      {aliases.length > 0 && <span className="muted">Also: {aliases.join(" · ")}</span>}
      <p className="chips">
        {r.genres.map((g) => (
          <span key={g} className="chip">
            {g}
          </span>
        ))}
        {r.themes.map((t) => (
          <span key={t} className="chip alt">
            {t}
          </span>
        ))}
      </p>
      {r.synopsis && (
        <p className="muted">
          {r.synopsis.length > 240 ? `${r.synopsis.slice(0, 240)}…` : r.synopsis}
        </p>
      )}

      {state.kind === "done" ? (
        <p role="status">
          {already && state.status === "UPDATED"
            ? "Already in the catalogue. "
            : state.status === "CREATED"
              ? "Imported. "
              : "Updated. "}
          <a href={`#/title/${state.titleId}`}>View title</a>
          {already && (
            <>
              {" · "}
              <button type="button" className="linklike" onClick={() => void run({})}>
                Refresh from MangaDex
              </button>
            </>
          )}
        </p>
      ) : state.kind === "ambiguous" ? (
        <div role="alert">
          <p>A similar title already exists. Nothing was changed. Is this the same story?</p>
          <ul>
            {state.candidates.map((c) => (
              <li key={c.id}>
                {c.mainTitle}{" "}
                <button type="button" onClick={() => void run({ linkToTitleId: c.id })}>
                  Yes, link to this one
                </button>
              </li>
            ))}
          </ul>
          <button type="button" className="danger" onClick={() => void run({ createNew: true })}>
            No, create it as a separate title
          </button>
        </div>
      ) : (
        <div className="progress">
          <button type="button" disabled={state.kind === "busy"} onClick={() => void run({})}>
            {state.kind === "busy" ? "Importing…" : "Import"}
          </button>
          {r.externalUrl && (
            <a href={r.externalUrl} target="_blank" rel="noreferrer noopener">
              View on MangaDex
            </a>
          )}
        </div>
      )}
      {state.kind === "error" && (
        <p role="alert" className="error">
          {state.message}
        </p>
      )}
    </li>
  );
}

export function AdminImportPage() {
  const { user, loading } = useAuth();
  const [q, setQ] = useState("");
  const [results, setResults] = useState<ProviderResult[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reindex, setReindex] = useState<ReindexResult | null>(null);
  const [reindexing, setReindexing] = useState(false);

  if (loading) return <p aria-busy="true">Loading…</p>;
  if (user?.role !== "ADMIN")
    return (
      <p className="error" role="alert">
        Administrator access required.
      </p>
    );

  async function search(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ results: ProviderResult[] }>(
        `/admin/providers/mangadex/search?q=${encodeURIComponent(q.trim())}`,
      );
      setResults(r.results);
    } catch (err) {
      setResults(null);
      setError(err instanceof Error ? err.message : "Search failed");
    } finally {
      setBusy(false);
    }
  }

  async function runReindex() {
    setReindexing(true);
    setError(null);
    try {
      setReindex(await api<ReindexResult>("/admin/story-finder/reindex", { method: "POST" }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Reindex failed");
    } finally {
      setReindexing(false);
    }
  }

  return (
    <>
      <h1>Import from MangaDex</h1>
      <p className="muted">
        Search for one title at a time and import it. Only Korean-origin titles rated "safe" are
        shown, and titles tagged Sexual Violence, Gore or Incest are left out. Imports never
        overwrite fields an admin has verified. Data and cover art are credited to MangaDex.
      </p>
      <form className="filters" role="search" onSubmit={search}>
        <input
          aria-label="Search MangaDex"
          placeholder="Search by title"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          required
          maxLength={100}
        />
        <button type="submit" disabled={busy}>
          {busy ? "Searching…" : "Search"}
        </button>
      </form>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {results && results.length === 0 && (
        <p className="muted">No matching titles (within the allowed content).</p>
      )}
      {results && results.length > 0 && (
        <ul className="stack">
          {results.map((r) => (
            <ResultCard key={r.externalId} r={r} />
          ))}
        </ul>
      )}

      <section className="card library-box wide">
        <h2>Story Finder index</h2>
        <p className="muted">
          Newly imported titles are only found by Story Finder after they are indexed. This builds
          their story text and embeddings (up to 200 titles per click).
        </p>
        <button type="button" onClick={() => void runReindex()} disabled={reindexing}>
          {reindexing ? "Indexing…" : "Update Story Finder index"}
        </button>
        {reindex && (
          <p role="status">
            Embedded {reindex.embedded} title{reindex.embedded === 1 ? "" : "s"}
            {reindex.pendingEmbeddings
              ? `; ${reindex.pendingEmbeddings} still waiting (click again)`
              : ""}
            .{reindex.note ? ` ${reindex.note}` : ""}
          </p>
        )}
      </section>
    </>
  );
}
