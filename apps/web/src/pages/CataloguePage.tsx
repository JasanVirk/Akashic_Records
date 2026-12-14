import { useEffect, useState } from "react";
import { api, type TitleList } from "../api";

const FORMATS = ["MANHWA", "MANGA", "MANHUA", "WEBTOON", "OTHER"];
const STATUSES = ["ONGOING", "COMPLETED", "HIATUS", "CANCELLED"];

function paramsOf(hash: string): URLSearchParams {
  const i = hash.indexOf("?");
  return new URLSearchParams(i === -1 ? "" : hash.slice(i + 1));
}

export function CataloguePage({ hash }: { hash: string }) {
  const params = paramsOf(hash);
  const [data, setData] = useState<TitleList | null>(null);
  const [genres, setGenres] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState(params.get("q") ?? "");
  const query = params.toString();

  useEffect(() => {
    api<{ genres: string[] }>("/genres")
      .then((r) => setGenres(r.genres))
      .catch(() => setGenres([]));
  }, []);

  useEffect(() => {
    let live = true;
    setData(null);
    setError(null);
    api<TitleList>(`/titles?${query}`)
      .then((r) => live && setData(r))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [query]);

  function update(changes: Record<string, string | null>, keepPage = false) {
    const next = new URLSearchParams(query);
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    if (!keepPage) next.delete("page");
    location.hash = `#/?${next.toString()}`;
  }

  const page = Number(params.get("page") ?? 1);

  return (
    <>
      <form
        className="filters"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          update({ q: text.trim() || null });
        }}
      >
        <input
          aria-label="Search titles"
          placeholder="Search titles or aliases"
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={100}
        />
        <button type="submit">Search</button>
        <select
          aria-label="Genre"
          value={params.get("genre") ?? ""}
          onChange={(e) => update({ genre: e.target.value || null })}
        >
          <option value="">All genres</option>
          {genres.map((g) => (
            <option key={g}>{g}</option>
          ))}
        </select>
        <select
          aria-label="Format"
          value={params.get("format") ?? ""}
          onChange={(e) => update({ format: e.target.value || null })}
        >
          <option value="">Any format</option>
          {FORMATS.map((f) => (
            <option key={f}>{f}</option>
          ))}
        </select>
        <select
          aria-label="Status"
          value={params.get("status") ?? ""}
          onChange={(e) => update({ status: e.target.value || null })}
        >
          <option value="">Any status</option>
          {STATUSES.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <select
          aria-label="Sort"
          value={params.get("sort") ?? "title"}
          onChange={(e) => update({ sort: e.target.value })}
        >
          <option value="title">Title A–Z</option>
          <option value="recent">Recently added</option>
          <option value="updated">Recently updated</option>
        </select>
      </form>

      {error && (
        <p role="alert" className="error">
          Could not load titles: {error}
        </p>
      )}
      {!data && !error && <p aria-busy="true">Loading…</p>}
      {data && data.results.length === 0 && (
        <p className="muted">No titles match. Try fewer filters.</p>
      )}
      {data && data.results.length > 0 && (
        <>
          <p className="muted">
            {data.total} title{data.total === 1 ? "" : "s"}
          </p>
          <ul className="grid">
            {data.results.map((t) => (
              <li key={t.id}>
                <a className="card tile" href={`#/title/${t.id}`}>
                  {t.coverUrl ? (
                    <img src={t.coverUrl} alt="" loading="lazy" width="256" height="362" />
                  ) : (
                    <div className="nocover" aria-hidden="true">
                      No cover
                    </div>
                  )}
                  <strong>{t.mainTitle}</strong>
                  <span className="muted">
                    {t.formatType} · {t.publicationStatus}
                  </span>
                </a>
              </li>
            ))}
          </ul>
          <nav className="pager" aria-label="Pagination">
            <button disabled={page <= 1} onClick={() => update({ page: String(page - 1) }, true)}>
              Previous
            </button>
            <span>
              Page {data.page} of {Math.max(1, data.totalPages)}
            </span>
            <button
              disabled={page >= data.totalPages}
              onClick={() => update({ page: String(page + 1) }, true)}
            >
              Next
            </button>
          </nav>
        </>
      )}
      <p className="muted attribution">Cover art and metadata from MangaDex where shown.</p>
    </>
  );
}
