import { useEffect, useState, type FormEvent } from "react";
import {
  api,
  ApiError,
  LIBRARY_STATUSES,
  STATUS_LABEL,
  type LibraryEntry,
  type LibraryStatus,
} from "../api";
import { useAuth } from "../auth";

// Library controls shown on a title page: add, change status, favourite, record progress, remove.
export function LibraryControls({ titleId }: { titleId: string }) {
  const { user } = useAuth();
  const [entry, setEntry] = useState<LibraryEntry | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    let live = true;
    setLoaded(false);
    api<{ entry: LibraryEntry }>(`/library/${titleId}`)
      .then((r) => {
        if (!live) return;
        setEntry(r.entry);
        setProgress(r.entry.lastReadChapterLabel ?? "");
      })
      .catch((e: unknown) => {
        if (live && !(e instanceof ApiError && e.status === 404))
          setError("Could not load your library entry.");
        if (live) setEntry(null);
      })
      .finally(() => live && setLoaded(true));
    return () => {
      live = false;
    };
  }, [titleId, user]);

  if (!user) {
    return (
      <p className="muted">
        <a href="#/login">Log in</a> to add this title to your library.
      </p>
    );
  }
  if (!loaded) return <p aria-busy="true">Loading your library…</p>;

  async function run(fn: () => Promise<void>) {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    }
  }

  const add = (status: LibraryStatus) =>
    run(async () =>
      setEntry(
        (
          await api<{ entry: LibraryEntry }>("/library", {
            method: "POST",
            body: { titleId, status },
          })
        ).entry,
      ),
    );
  const patch = (body: object) =>
    run(async () =>
      setEntry(
        (await api<{ entry: LibraryEntry }>(`/library/${titleId}`, { method: "PATCH", body }))
          .entry,
      ),
    );
  const remove = () =>
    run(async () => {
      await api(`/library/${titleId}`, { method: "DELETE" });
      setEntry(null);
      setProgress("");
    });

  function saveProgress(e: FormEvent) {
    e.preventDefault();
    void patch({ progress: progress.trim() === "" ? null : progress });
  }

  return (
    <section className="card library-box" aria-label="Your library">
      <h2>Your library</h2>
      {!entry ? (
        <label>
          Add to library as
          <select
            defaultValue=""
            onChange={(e) => e.target.value && void add(e.target.value as LibraryStatus)}
          >
            <option value="" disabled>
              Choose a status…
            </option>
            {LIBRARY_STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <>
          <label>
            Status
            <select value={entry.status} onChange={(e) => void patch({ status: e.target.value })}>
              {LIBRARY_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABEL[s]}
                </option>
              ))}
            </select>
          </label>
          <label className="row">
            <input
              type="checkbox"
              checked={entry.isFavourite}
              onChange={(e) => void patch({ isFavourite: e.target.checked })}
            />
            Favourite
          </label>
          <form onSubmit={saveProgress} className="progress">
            <label>
              Last chapter read
              <input
                value={progress}
                onChange={(e) => setProgress(e.target.value)}
                maxLength={100}
                placeholder="e.g. 12.5 or Side Story 3"
              />
            </label>
            <button type="submit">Save progress</button>
          </form>
          <button className="danger" onClick={() => void remove()}>
            Remove from library
          </button>
        </>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </section>
  );
}
