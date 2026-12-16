import { useEffect, useState, type FormEvent } from "react";
import { api, type StoryFilters, type StoryResult, type StorySearchResponse } from "../api";

const CONFIDENCE_LABEL: Record<StoryResult["confidence"], string> = {
  STRONG: "Strong match",
  POSSIBLE: "Possible match",
  WEAK: "Weak match",
};

function Checks({
  legend,
  options,
  selected,
  onChange,
}: {
  legend: string;
  options: string[];
  selected: string[];
  onChange: (next: string[]) => void;
}) {
  if (options.length === 0) return null;
  return (
    <fieldset className="checks">
      <legend>{legend}</legend>
      {options.map((o) => (
        <label key={o} className="row chip">
          <input
            type="checkbox"
            checked={selected.includes(o)}
            onChange={(e) =>
              onChange(e.target.checked ? [...selected, o] : selected.filter((x) => x !== o))
            }
          />
          {o}
        </label>
      ))}
    </fieldset>
  );
}

export function StoryFinderPage() {
  const [filters, setFilters] = useState<StoryFilters | null>(null);
  const [description, setDescription] = useState("");
  const [genres, setGenres] = useState<string[]>([]);
  const [subgenres, setSubgenres] = useState<string[]>([]);
  const [themes, setThemes] = useState<string[]>([]);
  const [format, setFormat] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [res, setRes] = useState<StorySearchResponse | null>(null);

  useEffect(() => {
    api<StoryFilters>("/story-finder/filters")
      .then(setFilters)
      .catch(() => setFilters(null));
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setRes(
        await api<StorySearchResponse>("/story-finder/search", {
          method: "POST",
          body: {
            ...(description.trim() ? { description } : {}),
            genres,
            subgenres,
            themes,
            ...(format ? { format } : {}),
            ...(status ? { status } : {}),
          },
        }),
      );
    } catch (err) {
      setRes(null);
      setError(err instanceof Error ? err.message : "Search failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h1>Story Finder</h1>
      <p className="muted">
        Describe what you remember about a story, even roughly. Results are ranked by how well they
        match the story information stored in the catalogue, and each one says why. This is a
        search, not a guess: weak matches are labelled as such.
      </p>
      <form className="card library-box wide" onSubmit={submit}>
        <label>
          What do you remember?
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={4}
            maxLength={1000}
            placeholder="e.g. the hero climbs a tower to take revenge for his sister"
          />
        </label>
        <details>
          <summary>Optional filters</summary>
          <div className="form-inner">
            <Checks
              legend="Genres"
              options={filters?.genres ?? []}
              selected={genres}
              onChange={setGenres}
            />
            <Checks
              legend="Subgenres"
              options={(filters?.subgenres ?? []).map((s) => s.name)}
              selected={subgenres}
              onChange={setSubgenres}
            />
            <Checks
              legend="Story elements"
              options={filters?.themes ?? []}
              selected={themes}
              onChange={setThemes}
            />
            <div className="filters">
              <select
                aria-label="Format"
                value={format}
                onChange={(e) => setFormat(e.target.value)}
              >
                <option value="">Any format</option>
                {(filters?.formats ?? []).map((f) => (
                  <option key={f}>{f}</option>
                ))}
              </select>
              <select
                aria-label="Status"
                value={status}
                onChange={(e) => setStatus(e.target.value)}
              >
                <option value="">Any status</option>
                {(filters?.statuses ?? []).map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </div>
            <p className="muted">
              Within one group any selection can match; every group you use must match.
            </p>
          </div>
        </details>
        <button type="submit" disabled={busy}>
          {busy ? "Searching…" : "Find stories"}
        </button>
      </form>

      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {res && (
        <section aria-live="polite">
          {res.notice && (
            <p role="status" className="notice">
              {res.notice}
            </p>
          )}
          {res.results.length === 0 ? (
            <p className="muted">No results.</p>
          ) : (
            <ol className="stack results">
              {res.results.map((r) => (
                <li key={r.id} className="card result">
                  <a href={`#/title/${r.id}`} className="result-head">
                    {r.coverUrl ? (
                      <img src={r.coverUrl} alt="" loading="lazy" width="96" height="136" />
                    ) : (
                      <div className="nocover small" aria-hidden="true">
                        No cover
                      </div>
                    )}
                    <strong>{r.mainTitle}</strong>
                  </a>
                  <div>
                    <span className={`badge ${r.confidence.toLowerCase()}`}>
                      {CONFIDENCE_LABEL[r.confidence]}
                    </span>
                    <span className="muted">
                      {" "}
                      {[r.formatType, r.publicationStatus]
                        .filter((v) => v !== "UNKNOWN")
                        .join(" · ")}
                    </span>
                    <ul className="why">
                      {r.explanation.map((line) => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                  </div>
                </li>
              ))}
            </ol>
          )}
          <p className="muted">
            Searched {res.coverage.searchable} of {res.coverage.total} titles; titles without story
            data can't be found here.
          </p>
        </section>
      )}
    </>
  );
}
