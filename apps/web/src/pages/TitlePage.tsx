import { useEffect, useState } from "react";
import { api, ApiError, type TitleDetail } from "../api";
import { LibraryControls } from "./LibraryControls";
import { CorrectionForm } from "./SuggestPages";

const date = (s: string) => new Date(s).toLocaleDateString();

export function TitlePage({ id }: { id: string }) {
  const [t, setT] = useState<TitleDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setT(null);
    setError(null);
    api<TitleDetail>(`/titles/${encodeURIComponent(id)}`)
      .then((r) => live && setT(r))
      .catch(
        (e: unknown) =>
          live &&
          setError(
            e instanceof ApiError && e.status === 404
              ? "Title not found."
              : "Could not load this title.",
          ),
      );
    return () => {
      live = false;
    };
  }, [id]);

  if (error)
    return (
      <p role="alert" className="error">
        {error} <a href="#/">Back to catalogue</a>
      </p>
    );
  if (!t) return <p aria-busy="true">Loading…</p>;

  return (
    <article className="detail">
      <a href="#/">← Catalogue</a>
      <div className="detail-head">
        {t.coverUrl ? (
          <figure>
            <img src={t.coverUrl} alt={`Cover of ${t.mainTitle}`} width="512" height="724" />
            {t.coverSource && <figcaption className="muted">Cover: {t.coverSource}</figcaption>}
          </figure>
        ) : (
          <div className="nocover big" aria-hidden="true">
            No cover
          </div>
        )}
        <div>
          <h1>{t.mainTitle}</h1>
          {t.originalTitle && <p className="muted">{t.originalTitle}</p>}
          <p>
            {t.formatType} · {t.publicationStatus}
          </p>
          {t.creators.length > 0 && (
            <p>{t.creators.map((c) => `${c.name} (${c.role.toLowerCase()})`).join(", ")}</p>
          )}
          <p className="chips">
            {t.genres.map((g) => (
              <span key={g} className="chip">
                {g}
              </span>
            ))}
            {t.subgenres.map((s) => (
              <span key={s.name} className="chip">
                {s.name}
              </span>
            ))}
            {t.themes.map((x) => (
              <span key={x} className="chip alt">
                {x}
              </span>
            ))}
          </p>
          {t.alternativeTitles.length > 0 && (
            <p className="muted">
              Also known as: {t.alternativeTitles.map((a) => a.name).join(" · ")}
            </p>
          )}
        </div>
      </div>

      <LibraryControls titleId={t.id} />
      <CorrectionForm titleId={t.id} />

      {t.synopsis && (
        <section>
          <h2>Synopsis</h2>
          <p>{t.synopsis}</p>
        </section>
      )}
      {t.storyDescription && (
        <section>
          <h2>Story</h2>
          <p>{t.storyDescription}</p>
        </section>
      )}

      <section>
        <h2>Scores by source</h2>
        {t.providerScores.length === 0 ? (
          <p className="muted">No provider scores yet.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Source</th>
                <th>Score</th>
                <th>Votes</th>
                <th>Retrieved</th>
              </tr>
            </thead>
            <tbody>
              {t.providerScores.map((p) => (
                <tr key={p.provider}>
                  <td>{p.source}</td>
                  <td>{p.score ?? "—"}</td>
                  <td>{p.scoreCount ?? "—"}</td>
                  <td>{date(p.retrievedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="muted">Scores are shown per source and are never combined.</p>
      </section>

      <section>
        <h2>Chapters indexed by source</h2>
        {t.chapterAvailability.length === 0 ? (
          <p className="muted">No chapter data yet.</p>
        ) : (
          <ul>
            {t.chapterAvailability.map((a) => (
              <li key={`${a.source}-${a.language}`}>
                {a.source} ({a.language}): {a.indexedChapterCount ?? "?"} chapters, latest{" "}
                {a.latestIndexedChapterLabel ?? "unknown"}
              </li>
            ))}
          </ul>
        )}
        <p className="muted">This is what the source has indexed, not an official release count.</p>
      </section>

      <section className="muted">
        Data from:{" "}
        {t.sources.length ? t.sources.map((s) => s.source).join(", ") : "no external source"}.
      </section>
    </article>
  );
}
