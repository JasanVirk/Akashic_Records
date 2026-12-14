export class ProviderHttpError extends Error {
  constructor(
    message: string,
    public status?: number,
  ) {
    super(message);
  }
}

/** 403 from a provider can mean an IP ban; retrying makes it worse, so we never retry it. */
export class ProviderBlockedError extends ProviderHttpError {}

export interface HttpClientOptions {
  userAgent: string;
  /** Minimum gap between request starts (rate limiting). */
  minIntervalMs: number;
  maxRetries?: number;
  timeoutMs?: number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  headers?: Record<string, string>;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

const RETRYABLE = new Set([429, 502, 503, 504]);

/**
 * Serialized JSON client: requests are spaced by minIntervalMs, 429/5xx are retried with bounded
 * exponential backoff (honouring Retry-After), and 403 is never retried.
 */
export class ProviderHttpClient {
  private chain: Promise<unknown> = Promise.resolve();
  private lastStart = 0;
  private readonly o: Required<Omit<HttpClientOptions, "headers">> & {
    headers: Record<string, string>;
  };

  constructor(options: HttpClientOptions) {
    this.o = {
      maxRetries: 3,
      timeoutMs: 15000,
      baseBackoffMs: 1000,
      maxBackoffMs: 30000,
      headers: {},
      fetchImpl: fetch,
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      now: () => Date.now(),
      ...options,
    };
  }

  getJson(url: string): Promise<unknown> {
    const run = () => this.execute(url);
    const result = this.chain.then(run, run);
    this.chain = result.catch(() => undefined);
    return result;
  }

  private async spacing() {
    const wait = this.lastStart + this.o.minIntervalMs - this.o.now();
    if (wait > 0) await this.o.sleep(wait);
    this.lastStart = this.o.now();
  }

  private backoff(attempt: number, retryAfter: string | null): number {
    const seconds = retryAfter ? Number(retryAfter) : NaN;
    const fromHeader = Number.isFinite(seconds) ? seconds * 1000 : 0;
    const exp = this.o.baseBackoffMs * 2 ** attempt;
    return Math.min(Math.max(fromHeader, exp), this.o.maxBackoffMs);
  }

  private async execute(url: string): Promise<unknown> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= this.o.maxRetries; attempt++) {
      await this.spacing();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.o.timeoutMs);
      try {
        const res = await this.o.fetchImpl(url, {
          headers: {
            Accept: "application/json",
            "User-Agent": this.o.userAgent,
            ...this.o.headers,
          },
          signal: controller.signal,
        });
        if (res.ok) return await res.json();
        if (res.status === 403) {
          throw new ProviderBlockedError(
            "Provider returned 403 (possible block); not retrying",
            403,
          );
        }
        if (!RETRYABLE.has(res.status)) {
          throw new ProviderHttpError(`Provider returned HTTP ${res.status}`, res.status);
        }
        lastError = new ProviderHttpError(`Provider returned HTTP ${res.status}`, res.status);
        if (attempt < this.o.maxRetries)
          await this.o.sleep(this.backoff(attempt, res.headers.get("retry-after")));
      } catch (err) {
        if (err instanceof ProviderHttpError) {
          if (!RETRYABLE.has(err.status ?? 0)) throw err;
          lastError = err;
        } else {
          // Network error or timeout: retry with backoff.
          lastError = new ProviderHttpError("Network error or timeout contacting provider");
          if (attempt < this.o.maxRetries) await this.o.sleep(this.backoff(attempt, null));
        }
      } finally {
        clearTimeout(timer);
      }
    }
    throw lastError instanceof Error ? lastError : new ProviderHttpError("Provider request failed");
  }
}
