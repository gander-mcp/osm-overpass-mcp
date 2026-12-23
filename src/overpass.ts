import { setTimeout as delayFor } from "node:timers/promises";

export const DEFAULT_BACKOFF_MS = 30_000;

/** First delay of the exponential backoff (doubles on each further attempt) for HTTP 502. */
const BAD_GATEWAY_BACKOFF_MS = 2_000;

// Bytes read before giving up, so a huge answer cannot exhaust memory. Far above the
// tool's result limit, because GeoJSON comes out smaller than the raw response.
export const MAX_BODY_BYTES = 10_000_000;

/** Rate limit (429) and server at capacity (502, 504). Not 406: it rejects the client itself (e.g. its User-Agent). */
const RETRYABLE_STATUS = new Set([429, 502, 504]);

export interface RunQueryOptions {
  endpoint: string;
  userAgent: string;
  /** Total time budget for the whole call: all attempts and backoff waits. */
  timeoutMs: number;
  /** Number of retries after the first attempt (total attempts = maxRetries + 1). */
  maxRetries: number;
  /** Aborted when the caller gives up: stops the request and any backoff wait. */
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

export type RunQueryResult =
  | { ok: true; body: string }
  | {
      ok: false;
      kind:
        | "rate_limited"
        | "timeout"
        | "http_error"
        | "network"
        | "cancelled"
        | "too_large"
        | "overpass_error";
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

const realSleep = (ms: number, signal?: AbortSignal) =>
  delayFor(ms, undefined, { signal });

/**
 * Execute an Overpass QL query against `endpoint`, retrying on rate limits and busy-server
 * responses for as long as the `timeoutMs` budget allows.
 * Returns a discriminated result rather than throwing.
 */
export async function runQuery(
  ql: string,
  opts: RunQueryOptions,
): Promise<RunQueryResult> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const sleep = opts.sleep ?? realSleep;
  const totalAttempts = opts.maxRetries + 1;
  const deadline = Date.now() + opts.timeoutMs;

  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetchImpl(opts.endpoint, {
        method: "POST",
        // A redirect could point anywhere, including inside the server's network.
        redirect: "manual",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": opts.userAgent,
        },
        body: new URLSearchParams({ data: ql }).toString(),
        signal: AbortSignal.any([
          AbortSignal.timeout(Math.max(0, deadline - Date.now())),
          ...(opts.signal ? [opts.signal] : []),
        ]),
      });
      const body = await readBody(res);
      if (body === undefined) {
        return {
          ok: false,
          kind: "too_large",
          message: `response is over ${MAX_BODY_BYTES} bytes; narrow the query or limit the output, e.g. 'out 100;'`,
        };
      }

      if (res.ok) {
        if (!isErrorPage(body)) return { ok: true, body };
        return {
          ok: false,
          kind: "overpass_error",
          message: `Overpass returned an error page with HTTP ${res.status}`,
          raw: body,
        };
      }

      if (!RETRYABLE_STATUS.has(res.status)) {
        return {
          ok: false,
          kind: "http_error",
          message: `Overpass returned HTTP ${res.status}`,
          raw: body,
        };
      }

      const retryAfter = res.headers.get("Retry-After");
      const delay =
        res.status === 502 && !retryAfter
          ? BAD_GATEWAY_BACKOFF_MS * 2 ** (attempt - 1)
          : parseRetryAfter(retryAfter);
      // Fail now rather than sleep into the deadline.
      if (attempt >= totalAttempts || delay >= deadline - Date.now()) {
        return {
          ok: false,
          kind: "rate_limited",
          message: `Overpass rejected the request (HTTP ${res.status}); gave up after ${attempt} attempt(s)`,
          raw: body,
        };
      }
      await sleep(delay, opts.signal);
    } catch (err) {
      if (opts.signal?.aborted) {
        return {
          ok: false,
          kind: "cancelled",
          message: "the caller cancelled the request",
        };
      }
      if (isTimeout(err)) {
        return {
          ok: false,
          kind: "timeout",
          message: `no response within the ${opts.timeoutMs}ms time budget (${attempt} attempt(s))`,
        };
      }
      return {
        ok: false,
        kind: "network",
        message: describeError(err),
      };
    }
  }
}

/** The body as text, or `undefined` once it passes {@link MAX_BODY_BYTES}. */
async function readBody(res: Response): Promise<string | undefined> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  // Returning from the loop cancels the stream, which stops the download.
  for await (const chunk of res.body ?? []) {
    size += chunk.byteLength;
    if (size > MAX_BODY_BYTES) return undefined;
    chunks.push(chunk);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

/** `fetch` hides the reason in `cause`; only its code, as the message names the endpoint host. */
function describeError(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const reason = (err.cause as { code?: string } | undefined)?.code;
  return reason ? `${err.message}: ${reason}` : err.message;
}

/** Overpass can report a failure as an HTML page with HTTP 200, e.g. `duplicate_query`. */
function isErrorPage(body: string): boolean {
  // The `<?xml` check keeps JSON and CSV results out: their tag values are user-editable.
  return (
    body.startsWith("<?xml") &&
    body.includes("<title>OSM3S Response</title>") &&
    body.includes(">Error</strong>:")
  );
}

function isTimeout(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === "TimeoutError" || err.name === "AbortError")
  );
}
