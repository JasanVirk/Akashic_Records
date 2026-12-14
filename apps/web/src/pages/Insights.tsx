import { useEffect, useState } from "react";
import {
  api,
  LIBRARY_STATUSES,
  STATUS_LABEL,
  type LibraryStats,
  type Recommendation,
} from "../api";

export function StatsPanel() {
  const [s, setS] = useState<LibraryStats | null>(null);
  useEffect(() => {
    api<LibraryStats>("/insights/stats")
      .then(setS)
      .catch(() => setS(null));
  }, []);
  if (!s || s.total === 0) return null;
  return (
    <section className="card stats" aria-label="Library stats">
      <h2>Your library in numbers</h2>
      <p>
        {s.total} title{s.total === 1 ? "" : "s"} · {s.favourites} favourite
        {s.favourites === 1 ? "" : "s"} · {s.withProgress} with a saved chapter
      </p>
      <ul className="chips">
        {LIBRARY_STATUSES.map((k) => (
          <li key={k} className="chip">
            {STATUS_LABEL[k]}: {s.byStatus[k] ?? 0}
          </li>
        ))}
      </ul>
      {s.topGenres.length > 0 && (
        <p className="muted">
          Most common genres: {s.topGenres.map((g) => `${g.name} (${g.count})`).join(", ")}
        </p>
      )}
    </section>
  );
}

export function Recommendations() {
  const [recs, setRecs] = useState<Recommendation[] | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    api<{ results: Recommendation[]; notice?: string }>("/insights/recommendations")
      .then((r) => {
        setRecs(r.results);
        setNotice(r.notice ?? null);
      })
      .catch(() => setError(true));
  }, []);

  if (error) return <p className="muted">Recommendations are unavailable right now.</p>;
  if (!recs) return null;
  return (
    <section>
      <h2>Recommended for you</h2>
      {recs.length === 0 ? (
        <p className="muted">
          {notice ?? "No recommendations yet. More titles in the catalogue will give more matches."}
        </p>
      ) : (
        <ul className="grid">
          {recs.map((r) => (
            <li key={r.id}>
              <a className="card tile" href={`#/title/${r.id}`}>
                {r.coverUrl ? (
                  <img src={r.coverUrl} alt="" loading="lazy" width="256" height="362" />
                ) : (
                  <div className="nocover" aria-hidden="true">
                    No cover
                  </div>
                )}
                <strong>{r.mainTitle}</strong>
                {r.reasons.map((reason) => (
                  <span key={reason} className="muted">
                    {reason}
                  </span>
                ))}
              </a>
            </li>
          ))}
        </ul>
      )}
      <p className="muted">
        Based only on the genres and themes of titles in your library. Dropped titles count against
        their genres.
      </p>
    </section>
  );
}
