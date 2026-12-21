import { useState, type ChangeEvent } from "react";
import { api } from "../api";
import { useAuth } from "../auth";

type Format = "akashic-json" | "akashic-csv" | "mal-xml";

interface PreviewRow {
  index: number;
  title: string;
  action: "create" | "conflict" | "unmatched" | "ambiguous" | "duplicate";
  match:
    | { kind: "matched"; titleId: string; mainTitle: string; by: string }
    | { kind: "ambiguous"; candidates: { titleId: string; mainTitle: string }[] }
    | { kind: "unmatched" };
  incoming: { status: string; progress: string | null };
  existing: { status: string; progress: string | null } | null;
  progressBackwards: boolean;
  warnings: string[];
}

interface Preview {
  summary: {
    create: number;
    conflict: number;
    unmatched: number;
    ambiguous: number;
    duplicate: number;
    errors: number;
    total: number;
  };
  ignoredFields: string[];
  errors: { index: number; title: string | null; message: string }[];
  rows: PreviewRow[];
}

interface Outcome {
  created: number;
  replaced: number;
  kept: number;
  skipped: { unmatched: number; ambiguous: number; duplicate: number; invalid: number };
  failed: { index: number; title: string; message: string }[];
  errors: { index: number; title: string | null; message: string }[];
  unmatched: { index: number; title: string; reason: string }[];
}

const LABEL: Record<Format, string> = {
  "akashic-json": "Akashic Records export (JSON)",
  "akashic-csv": "Akashic Records export (CSV)",
  "mal-xml": "MyAnimeList manga list export (XML)",
};

const status = (s: string) => s.replace(/_/g, " ").toLowerCase();

function guessFormat(name: string): Format {
  const n = name.toLowerCase();
  if (n.endsWith(".json")) return "akashic-json";
  if (n.endsWith(".csv")) return "akashic-csv";
  return "mal-xml";
}

/** MyAnimeList serves its export as .xml.gz, so gzip is unpacked in the browser. */
async function readFile(file: File): Promise<string> {
  if (!file.name.toLowerCase().endsWith(".gz")) return file.text();
  const stream = file.stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).text();
}

export function LibraryTransferPage() {
  const { user, loading } = useAuth();
  const [format, setFormat] = useState<Format>("akashic-json");
  const [content, setContent] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [decisions, setDecisions] = useState<Record<string, "keep" | "replace">>({});
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (loading) return <p aria-busy="true">Loading…</p>;
  if (!user) {
    return (
      <p role="alert">
        <a href="#/login">Log in</a> to import or export your library.
      </p>
    );
  }

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    setPreview(null);
    setOutcome(null);
    setDecisions({});
    setError(null);
    if (!file) return;
    if (file.size > 3_000_000) {
      setContent(null);
      setError("That file is larger than 3 MB, which is more than a library file should be.");
      return;
    }
    try {
      setContent(await readFile(file));
      setFileName(file.name);
      setFormat(guessFormat(file.name));
    } catch {
      setContent(null);
      setError("The file could not be read.");
    }
  }

  async function run<T>(path: "preview" | "commit"): Promise<T | null> {
    setBusy(true);
    setError(null);
    try {
      return await api<T>(`/library-transfer/${path}`, {
        method: "POST",
        body: { format, content, ...(path === "commit" ? { decisions } : {}) },
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function doPreview() {
    setOutcome(null);
    const p = await run<Preview>("preview");
    if (p) setPreview(p);
  }

  async function doCommit() {
    const o = await run<Outcome>("commit");
    if (o) {
      setOutcome(o);
      setPreview(null);
    }
  }

  const replaceCount = Object.values(decisions).filter((d) => d === "replace").length;
  const importable = preview ? preview.summary.create + replaceCount : 0;

  return (
    <>
      <h1>Import and export</h1>
      <section className="card library-box wide">
        <h2>Export your library</h2>
        <p className="muted">
          Downloads only your own entries (titles, status, progress, dates, favourites). It contains
          no account details. JSON can be imported back; CSV opens in a spreadsheet and can be
          imported too.
        </p>
        <p className="progress">
          <a className="button" href="/api/library-transfer/export?format=json" download>
            Download JSON
          </a>
          <a className="button" href="/api/library-transfer/export?format=csv" download>
            Download CSV
          </a>
        </p>
      </section>

      <section className="card library-box wide">
        <h2>Import a list</h2>
        <p className="muted">
          Import an Akashic Records export, or your manga list exported from MyAnimeList (Profile,
          then Export My List; the .xml.gz file works as is). Entries are matched to titles already
          in this catalogue by id or exact name. Nothing is created from the file, nothing is
          guessed, and you see a preview before anything changes.
        </p>
        <label>
          File type
          <select
            value={format}
            onChange={(e) => {
              setFormat(e.target.value as Format);
              setPreview(null);
            }}
          >
            {(Object.keys(LABEL) as Format[]).map((f) => (
              <option key={f} value={f}>
                {LABEL[f]}
              </option>
            ))}
          </select>
        </label>
        <label>
          File
          <input type="file" accept=".json,.csv,.xml,.gz" onChange={(e) => void onFile(e)} />
        </label>
        <button type="button" disabled={!content || busy} onClick={() => void doPreview()}>
          {busy && !preview ? "Reading…" : "Preview import"}
        </button>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
      </section>

      {preview && (
        <section className="card library-box wide" aria-label="Import preview">
          <h2>Preview{fileName ? `: ${fileName}` : ""}</h2>
          <p role="status">
            {preview.summary.total} entries in the file. {preview.summary.create} will be added
            {preview.summary.conflict > 0 &&
              `, ${preview.summary.conflict} already in your library (kept unless you choose otherwise)`}
            {preview.summary.unmatched + preview.summary.ambiguous > 0 &&
              `, ${preview.summary.unmatched + preview.summary.ambiguous} could not be matched`}
            {preview.summary.duplicate > 0 && `, ${preview.summary.duplicate} repeated in the file`}
            {preview.summary.errors > 0 && `, ${preview.summary.errors} invalid`}.
          </p>
          {preview.ignoredFields.length > 0 && (
            <p className="muted">
              Not imported (this app does not store them): {preview.ignoredFields.join(", ")}.
            </p>
          )}
          <table className="plain">
            <thead>
              <tr>
                <th>In the file</th>
                <th>Result</th>
                <th>Incoming</th>
                <th>Now in your library</th>
              </tr>
            </thead>
            <tbody>
              {preview.rows.map((r) => (
                <tr key={r.index}>
                  <td>{r.title}</td>
                  <td>
                    {r.action === "create" && (
                      <span>
                        Add as <strong>{r.match.kind === "matched" ? r.match.mainTitle : ""}</strong>
                      </span>
                    )}
                    {r.action === "conflict" && (
                      <label>
                        Already added:{" "}
                        <select
                          aria-label={`What to do with ${r.title}`}
                          value={decisions[String(r.index)] ?? "keep"}
                          onChange={(e) =>
                            setDecisions((d) => ({
                              ...d,
                              [String(r.index)]: e.target.value as "keep" | "replace",
                            }))
                          }
                        >
                          <option value="keep">Keep mine</option>
                          <option value="replace">Use the imported values</option>
                        </select>
                      </label>
                    )}
                    {r.action === "unmatched" && <span className="muted">Not in this catalogue</span>}
                    {r.action === "ambiguous" && (
                      <span className="muted">
                        Several titles share this name:{" "}
                        {r.match.kind === "ambiguous"
                          ? r.match.candidates.map((c) => c.mainTitle).join(", ")
                          : ""}
                      </span>
                    )}
                    {r.action === "duplicate" && <span className="muted">Repeated in the file</span>}
                  </td>
                  <td>
                    {status(r.incoming.status)}
                    {r.incoming.progress ? `, chapter ${r.incoming.progress}` : ""}
                  </td>
                  <td>
                    {r.existing
                      ? `${status(r.existing.status)}${r.existing.progress ? `, chapter ${r.existing.progress}` : ""}`
                      : ""}
                    {r.progressBackwards && (
                      <span className="error"> (imported progress is lower)</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {preview.errors.length > 0 && (
            <details>
              <summary>{preview.errors.length} invalid entries</summary>
              <ul>
                {preview.errors.map((e) => (
                  <li key={e.index}>
                    #{e.index + 1} {e.title ?? "(no title)"}: {e.message}
                  </li>
                ))}
              </ul>
            </details>
          )}
          <button type="button" disabled={busy || importable === 0} onClick={() => void doCommit()}>
            {busy ? "Importing…" : `Import ${importable} ${importable === 1 ? "entry" : "entries"}`}
          </button>
        </section>
      )}

      {outcome && (
        <section className="card library-box wide" aria-label="Import result">
          <h2>Import finished</h2>
          <p role="status">
            Added {outcome.created}, replaced {outcome.replaced}, kept {outcome.kept} as they were.
            Skipped: {outcome.skipped.unmatched + outcome.skipped.ambiguous} unmatched,{" "}
            {outcome.skipped.duplicate} repeated, {outcome.skipped.invalid} invalid
            {outcome.failed.length > 0 ? `, ${outcome.failed.length} failed to save` : ""}.
          </p>
          {outcome.unmatched.length > 0 && (
            <details open>
              <summary>Not matched ({outcome.unmatched.length})</summary>
              <p className="muted">
                These are not in the catalogue yet. You can suggest them from the Suggest page and
                import again later.
              </p>
              <ul>
                {outcome.unmatched.map((u) => (
                  <li key={u.index}>
                    {u.title}
                    {u.reason === "ambiguous" ? " (several titles share this name)" : ""}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {outcome.failed.length > 0 && (
            <ul>
              {outcome.failed.map((f) => (
                <li key={f.index} className="error">
                  {f.title}: {f.message}
                </li>
              ))}
            </ul>
          )}
          <a href="#/library">Go to my library</a>
        </section>
      )}
    </>
  );
}
