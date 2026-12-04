export const DEFAULT_BACKOFF_MS = 30_000;

/** Status codes that mean "back off and retry" per the Overpass usage policy, plus 504 (server too busy). */
const RETRYABLE_STATUS = new Set([429, 406, 504]);

export interface RunQueryOptions {
  endpoint: string;
  userAgent: string;
  timeoutMs: number;
  /** Number of retries after the first attempt (total attempts = maxRetries + 1). */
  maxRetries: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

export type RunQueryResult =
  | { ok: true; body: string }
  | {
      ok: false;
      kind: "rate_limited" | "timeout" | "http_error" | "network";
      message: string;
      raw?: string;
    };

/**
 * Parse an HTTP `Retry-After` header into milliseconds.
 * Accepts delta-seconds (`"120"`) or an HTTP-date; anything else falls back to {@link DEFAULT_BACKOFF_MS}.
 */
export function parseRetryAfter(
  value: string | null | undefined,
  now = Date.now(),
): number {
  if (value == null || value.trim() === "") return DEFAULT_BACKOFF_MS;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, Math.round(seconds * 1000));
  const date = Date.parse(value);
  if (!Number.isNaN(date)) return Math.max(0, date - now);
  return DEFAULT_BACKOFF_MS;
}

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Execute an Overpass QL query against `endpoint`, retrying on rate limits and timeouts.
 * Returns a discriminated result rather than throwing.
 */
export async function runQuery(
  ql: string,
  opts: RunQueryOptions,
): Promise<RunQueryResult> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const sleep = opts.sleep ?? realSleep;
  const totalAttempts = opts.maxRetries + 1;
  let last: RunQueryResult = {
    ok: false,
    kind: "network",
    message: "no attempt made",
  };

  for (let attempt = 1; attempt <= totalAttempts; attempt++) {
    try {
      const res = await fetchImpl(opts.endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": opts.userAgent,
        },
        body: new URLSearchParams({ data: ql }).toString(),
        signal: AbortSignal.timeout(opts.timeoutMs),
      });
      const body = await res.text();

      if (res.ok) return { ok: true, body };

      if (RETRYABLE_STATUS.has(res.status)) {
        last = {
          ok: false,
          kind: "rate_limited",
          message: `Overpass rejected the request (HTTP ${res.status}); retries exhausted after ${totalAttempts} attempt(s)`,
          raw: body,
        };
        if (attempt < totalAttempts) {
          await sleep(parseRetryAfter(res.headers.get("Retry-After")));
          continue;
        }
        return last;
      }

      return {
        ok: false,
        kind: "http_error",
        message: `Overpass returned HTTP ${res.status}`,
        raw: body,
      };
    } catch (err) {
      if (isTimeout(err)) {
        last = {
          ok: false,
          kind: "timeout",
          message: `request timed out after ${opts.timeoutMs}ms`,
        };
        if (attempt < totalAttempts) continue;
        return last;
      }
      return {
        ok: false,
        kind: "network",
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }
  return last;
}

function isTimeout(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === "TimeoutError" || err.name === "AbortError")
  );
}
