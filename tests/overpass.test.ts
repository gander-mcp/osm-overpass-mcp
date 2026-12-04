import { describe, it } from "node:test";
import { expect } from "expect";
import {
  DEFAULT_BACKOFF_MS,
  parseRetryAfter,
  type RunQueryOptions,
  runQuery,
} from "../src/overpass.ts";

const baseOpts: RunQueryOptions = {
  endpoint: "https://overpass.example/api/interpreter",
  userAgent: "test-agent/1",
  timeoutMs: 1000,
  maxRetries: 2,
};

function timeoutError() {
  return Object.assign(new Error("timed out"), { name: "TimeoutError" });
}

describe("parseRetryAfter", () => {
  it("parses delta-seconds", () => {
    expect(parseRetryAfter("120")).toBe(120_000);
    expect(parseRetryAfter("0")).toBe(0);
  });

  it("parses an HTTP-date relative to now", () => {
    const now = Date.parse("2026-01-01T00:00:00Z");
    expect(parseRetryAfter("Thu, 01 Jan 2026 00:00:30 GMT", now)).toBe(30_000);
  });

  it("falls back to the default backoff for missing or unparseable values", () => {
    expect(parseRetryAfter(null)).toBe(DEFAULT_BACKOFF_MS);
    expect(parseRetryAfter("")).toBe(DEFAULT_BACKOFF_MS);
    expect(parseRetryAfter("soon")).toBe(DEFAULT_BACKOFF_MS);
  });
});

describe("runQuery", () => {
  it("returns the body on HTTP 200", async () => {
    const fetchImpl = (async () =>
      new Response("<osm/>", { status: 200 })) as unknown as typeof fetch;
    const res = await runQuery("node(1);out;", { ...baseOpts, fetchImpl });
    expect(res).toEqual({ ok: true, body: "<osm/>" });
  });

  it("POSTs the query url-encoded in `data` with the User-Agent header", async () => {
    let seenUrl: string | undefined;
    let seenInit: RequestInit | undefined;
    const fetchImpl = (async (url: string, init: RequestInit) => {
      seenUrl = url;
      seenInit = init;
      return new Response("ok", { status: 200 });
    }) as unknown as typeof fetch;

    await runQuery("area[name=Kraków];out;", { ...baseOpts, fetchImpl });

    expect(seenUrl).toBe(baseOpts.endpoint);
    expect(seenInit?.method).toBe("POST");
    const headers = seenInit?.headers as Record<string, string>;
    expect(headers["User-Agent"]).toBe("test-agent/1");
    expect(headers["Content-Type"]).toBe("application/x-www-form-urlencoded");
    expect(seenInit?.body).toBe("data=area%5Bname%3DKrak%C3%B3w%5D%3Bout%3B");
  });

  it("returns http_error without retrying on HTTP 400", async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      return new Response("line 1: parse error", { status: 400 });
    }) as unknown as typeof fetch;

    const res = await runQuery("bad!", { ...baseOpts, fetchImpl });

    expect(calls).toBe(1);
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("unreachable");
    expect(res.kind).toBe("http_error");
    expect(res.raw).toContain("parse error");
  });

  it("retries after Retry-After on 429 then succeeds", async () => {
    const slept: number[] = [];
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      return calls === 1
        ? new Response("slow down", {
            status: 429,
            headers: { "Retry-After": "5" },
          })
        : new Response("<osm/>", { status: 200 });
    }) as unknown as typeof fetch;

    const res = await runQuery("node(1);out;", {
      ...baseOpts,
      fetchImpl,
      sleep: async (ms) => {
        slept.push(ms);
      },
    });

    expect(res).toEqual({ ok: true, body: "<osm/>" });
    expect(calls).toBe(2);
    expect(slept).toEqual([5000]);
  });

  it("falls back to the default backoff when 429 has no Retry-After", async () => {
    const slept: number[] = [];
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      return calls === 1
        ? new Response("slow down", { status: 429 })
        : new Response("ok", { status: 200 });
    }) as unknown as typeof fetch;

    await runQuery("node(1);out;", {
      ...baseOpts,
      fetchImpl,
      sleep: async (ms) => {
        slept.push(ms);
      },
    });

    expect(slept).toEqual([DEFAULT_BACKOFF_MS]);
  });

  it("returns rate_limited after exactly maxRetries+1 attempts when 429 never clears", async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      return new Response("slow down", {
        status: 429,
        headers: { "Retry-After": "1" },
      });
    }) as unknown as typeof fetch;

    const res = await runQuery("node(1);out;", {
      ...baseOpts,
      maxRetries: 2,
      fetchImpl,
      sleep: async () => {},
    });

    expect(calls).toBe(3);
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("unreachable");
    expect(res.kind).toBe("rate_limited");
    expect(res.message).toContain("retries exhausted");
  });

  it("retries on HTTP 504 (server too busy) then succeeds", async () => {
    const slept: number[] = [];
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      return calls === 1
        ? new Response("server too busy", { status: 504 })
        : new Response("<osm/>", { status: 200 });
    }) as unknown as typeof fetch;

    const res = await runQuery("node(1);out;", {
      ...baseOpts,
      fetchImpl,
      sleep: async (ms) => {
        slept.push(ms);
      },
    });

    expect(res).toEqual({ ok: true, body: "<osm/>" });
    expect(calls).toBe(2);
    expect(slept).toEqual([DEFAULT_BACKOFF_MS]);
  });

  it("returns rate_limited after exactly maxRetries+1 attempts when 504 never clears", async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      return new Response("server too busy", { status: 504 });
    }) as unknown as typeof fetch;

    const res = await runQuery("node(1);out;", {
      ...baseOpts,
      maxRetries: 2,
      fetchImpl,
      sleep: async () => {},
    });

    expect(calls).toBe(3);
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("unreachable");
    expect(res.kind).toBe("rate_limited");
    expect(res.message).toContain("retries exhausted");
  });

  it("treats a timeout as a retryable attempt and reports it when exhausted", async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      throw timeoutError();
    }) as unknown as typeof fetch;

    const res = await runQuery("node(1);out;", {
      ...baseOpts,
      maxRetries: 1,
      fetchImpl,
      sleep: async () => {},
    });

    expect(calls).toBe(2);
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("unreachable");
    expect(res.kind).toBe("timeout");
  });

  it("returns network for a non-timeout fetch failure", async () => {
    const fetchImpl = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;

    const res = await runQuery("node(1);out;", { ...baseOpts, fetchImpl });
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("unreachable");
    expect(res.kind).toBe("network");
  });
});
