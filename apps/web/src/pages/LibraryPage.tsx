import { useEffect, useState } from "react";
import { api, LIBRARY_STATUSES, STATUS_LABEL, type LibraryEntry, type LibraryList } from "../api";
import { useAuth } from "../auth";
import { Recommendations, StatsPanel } from "./Insights";

function Row({ e }: { e: LibraryEntry }) {
  return (
    <li>
      <a className="card tile" href={`#/title/${e.titleId}`}>
        {e.coverUrl ? (
          <img src={e.coverUrl} alt="" loading="lazy" width="256" height="362" />
        ) : (
          <div className="nocover" aria-hidden="true">
            No cover
          </div>
        )}
        <strong>
          {e.isFavourite ? "★ " : ""}
          {e.mainTitle}
        </strong>
        <span className="muted">{STATUS_LABEL[e.status]}</span>
        {e.lastReadChapterLabel && (
          <span className="muted">Last read: {e.lastReadChapterLabel}</span>
        )}
      </a>
    </li>
  );
}

export function LibraryPage() {
  const { user, loading } = useAuth();
  const [status, setStatus] = useState("");
  const [favOnly, setFavOnly] = useState(false);
  const [list, setList] = useState<LibraryList | null>(null);
  const [cont, setCont] = useState<LibraryEntry[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    api<{ results: LibraryEntry[] }>("/library/continue")
      .then((r) => setCont(r.results))
      .catch(() => setCont([]));
  }, [user]);

  useEffect(() => {
    if (!user) return;
    let live = true;
    setList(null);
    setError(null);
    const q = new URLSearchParams({ pageSize: "50" });
    if (status) q.set("status", status);
    if (favOnly) q.set("favourite", "true");
    api<LibraryList>(`/library?${q}`)
      .then((r) => live && setList(r))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [user, status, favOnly]);

  if (loading) return <p aria-busy="true">Loading…</p>;
  if (!user)
    return (
      <p>
        <a href="#/login">Log in</a> to see your library.
      </p>
    );

  return (
    <>
      <h1>My library</h1>
      <StatsPanel />
      {cont.length > 0 && (
        <section>
          <h2>Continue reading</h2>
          <ul className="grid">
            {cont.map((e) => (
              <Row key={e.titleId} e={e} />
            ))}
          </ul>
        </section>
      )}
      <div className="filters">
        <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          {LIBRARY_STATUSES.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABEL[s]}
            </option>
          ))}
        </select>
        <label className="row">
          <input type="checkbox" checked={favOnly} onChange={(e) => setFavOnly(e.target.checked)} />{" "}
          Favourites only
        </label>
      </div>
      {error && (
        <p role="alert" className="error">
          Could not load your library: {error}
        </p>
      )}
      {!list && !error && <p aria-busy="true">Loading…</p>}
      {list && list.results.length === 0 && (
        <p className="muted">
          Nothing here yet. <a href="#/">Browse the catalogue</a>.
        </p>
      )}
      {list && list.results.length > 0 && (
        <ul className="grid">
          {list.results.map((e) => (
            <Row key={e.titleId} e={e} />
          ))}
        </ul>
      )}
      <Recommendations />
    </>
  );
}
