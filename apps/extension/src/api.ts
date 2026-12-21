// The extension's only network access: the Akashic Records API, with a device token.
// No cookies are ever sent (credentials: "omit"), and nothing here reads a web page.

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface ContinueEntry {
  titleId: string;
  mainTitle: string;
  status: string;
  lastReadChapterLabel: string | null;
  coverUrl: string | null;
}

interface CallInit {
  method?: string;
  token?: string;
  body?: unknown;
}

export function createApi(origin: string, fetchImpl: typeof fetch = (...a) => fetch(...a)) {
  async function call<T>(path: string, init: CallInit = {}): Promise<T> {
    const headers: Record<string, string> = {};
    if (init.token) headers.Authorization = `Bearer ${init.token}`;
    if (init.body !== undefined) headers["Content-Type"] = "application/json";
    let res: Response;
    try {
      res = await fetchImpl(`${origin}/api/extension${path}`, {
        method: init.method ?? "GET",
        headers,
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        credentials: "omit",
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new ApiError(0, "NETWORK", "Could not reach Akashic Records. Is the server running?");
    }
    if (res.status === 204) return undefined as T;
    const data = (await res.json().catch(() => ({}))) as {
      error?: { code?: string; message?: string };
    };
    if (!res.ok) {
      throw new ApiError(res.status, data.error?.code ?? "ERROR", data.error?.message ?? "Request failed");
    }
    return data as T;
  }

  return {
    connect: (code: string, label: string) =>
      call<{ token: string }>("/connect", { method: "POST", body: { code, label } }),
    me: (token: string) => call<{ user: { displayName: string } }>("/me", { token }),
    continueList: (token: string) =>
      call<{ results: ContinueEntry[] }>("/continue", { token }),
    manualProgress: (token: string, titleId: string, progress: string) =>
      call<{ entry: ContinueEntry }>(`/library/${encodeURIComponent(titleId)}`, {
        method: "PATCH",
        token,
        body: { progress },
      }),
    disconnect: (token: string) => call<void>("/disconnect", { method: "POST", token }),
  };
}
export type Api = ReturnType<typeof createApi>;
