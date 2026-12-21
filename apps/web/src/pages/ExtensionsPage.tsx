import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { useAuth } from "../auth";

interface Device {
  id: string;
  label: string;
  createdAt: string;
  lastUsedAt: string;
  status: "ACTIVE" | "REVOKED" | "EXPIRED";
}

const when = (iso: string) => new Date(iso).toLocaleString();

export function ExtensionsPage() {
  const { user, loading } = useAuth();
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [code, setCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setDevices((await api<{ results: Device[] }>("/extension/devices")).results);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load devices");
    }
  }, []);

  useEffect(() => {
    if (user) void load();
  }, [user, load]);

  if (loading) return <p aria-busy="true">Loading…</p>;
  if (!user) {
    return (
      <p role="alert">
        <a href="#/login">Log in</a> to connect a browser extension.
      </p>
    );
  }

  async function createCode() {
    setBusy(true);
    setError(null);
    try {
      setCode(await api("/extension/connection-codes", { method: "POST", body: undefined }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create a code");
    } finally {
      setBusy(false);
    }
  }

  async function revoke(d: Device) {
    setError(null);
    try {
      await api(`/extension/devices/${d.id}`, { method: "DELETE" });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not remove the device");
    }
  }

  return (
    <>
      <h1>Connected extensions</h1>
      <section className="card library-box wide">
        <h2>Connect an extension</h2>
        <p className="muted">
          Create a one-time code, then paste it into the extension. The code works once and expires
          after 10 minutes. The extension can then read your Continue Reading list and record
          reading progress, nothing else. You can disconnect it here at any time.
        </p>
        <button type="button" onClick={() => void createCode()} disabled={busy}>
          {busy ? "Creating…" : "Create a connection code"}
        </button>
        {code && (
          <div role="status">
            <p>
              Your code: <strong className="code">{code.code}</strong>
            </p>
            <p className="muted">
              Expires at {new Date(code.expiresAt).toLocaleTimeString()}. It will not be shown
              again.
            </p>
          </div>
        )}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
      </section>

      <section className="card library-box wide">
        <h2>Your devices</h2>
        {devices === null ? (
          <p aria-busy="true">Loading…</p>
        ) : devices.length === 0 ? (
          <p className="muted">No extension is connected.</p>
        ) : (
          <table className="plain">
            <thead>
              <tr>
                <th>Device</th>
                <th>Connected</th>
                <th>Last used</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {devices.map((d) => (
                <tr key={d.id}>
                  <td>{d.label}</td>
                  <td>{when(d.createdAt)}</td>
                  <td>{when(d.lastUsedAt)}</td>
                  <td>{d.status.toLowerCase()}</td>
                  <td>
                    {d.status === "ACTIVE" && (
                      <button
                        type="button"
                        className="danger"
                        aria-label={`Disconnect ${d.label}`}
                        onClick={() => void revoke(d)}
                      >
                        Disconnect
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="muted">
          A device that has not been used for 90 days is disconnected automatically.
        </p>
      </section>
    </>
  );
}
