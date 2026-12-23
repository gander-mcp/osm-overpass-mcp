import { once } from "node:events";
import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { expect } from "expect";
import {
  DEFAULT_BACKOFF_MS,
  MAX_BODY_BYTES,
  parseRetryAfter,
  type RunQueryOptions,
  runQuery,
} from "../src/overpass.ts";

const baseOpts: RunQueryOptions = {
  endpoint: "https://overpass.example/api/interpreter",
  userAgent: "test-agent/1",
  timeoutMs: 60_000,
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

  it("stops reading a response over the byte limit", async () => {
    let cancelled = false;
    const chunk = new Uint8Array(1_000_000);
    const endless = new ReadableStream({
      pull: (controller) => controller.enqueue(chunk),
      cancel: () => {
        cancelled = true;
      },
    });
    const fetchImpl = (async () =>
      new Response(endless)) as unknown as typeof fetch;
    const res = await runQuery("node;out;", { ...baseOpts, fetchImpl });
    expect(res).toMatchObject({ ok: false, kind: "too_large" });
    expect(res).toMatchObject({
      message: expect.stringContaining(String(MAX_BODY_BYTES)),
    });
    expect(cancelled).toBe(true);
  });

  it("fails an HTML error page with HTTP 200 without retrying", async () => {
    const page = `<?xml version="1.0" encoding="UTF-8"?>
<html><head><title>OSM3S Response</title></head><body>
<p><strong style="color:#FF0000">Error</strong>: runtime error: open64: 0 Success /osm3s_osm_base Dispatcher_Client::request_read_and_idx::duplicate_query </p>
</body></html>`;
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      return new Response(page, { status: 200 });
    }) as unknown as typeof fetch;

    const res = await runQuery("node(1);out;", { ...baseOpts, fetchImpl });

    expect(calls).toBe(1);
    expect(res).toMatchObject({ ok: false, kind: "overpass_error", raw: page });
  });

  it("passes an XML result carrying a remark through", async () => {
    const body = "<osm><remark> runtime error: out of memory </remark></osm>";
    const fetchImpl = (async () =>
      new Response(body, { status: 200 })) as unknown as typeof fetch;
    const res = await runQuery("node(1);out;", { ...baseOpts, fetchImpl });
    expect(res).toEqual({ ok: true, body });
  });

  it("passes JSON whose tags quote an error page through", async () => {
    const body = JSON.stringify({
      note: "<title>OSM3S Response</title> >Error</strong>:",
    });
    const fetchImpl = (async () =>
      new Response(body, { status: 200 })) as unknown as typeof fetch;
    const res = await runQuery("node(1);out;", { ...baseOpts, fetchImpl });
    expect(res).toEqual({ ok: true, body });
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

  // Real servers: a faked `fetch` would never follow the redirect.
  for (const status of [302, 307]) {
    it(`returns http_error for HTTP ${status} without requesting the target`, async () => {
      let reached = 0;
      const listen = async (handler: RequestListener) => {
        const server = createServer(handler).listen(0, "127.0.0.1");
        await once(server, "listening");
        const { port } = server.address() as AddressInfo;
        return { server, url: `http://127.0.0.1:${port}/` };
      };
      const target = await listen((_req, res) => {
        reached++;
        res.end("internal");
      });
      const endpoint = await listen((_req, res) => {
        res.writeHead(status, { Location: target.url }).end();
      });
      try {
        const res = await runQuery("node(1);out;", {
          ...baseOpts,
          endpoint: endpoint.url,
        });

        expect(reached).toBe(0);
        expect(res).toMatchObject({
          ok: false,
          kind: "http_error",
          message: `Overpass returned HTTP ${status}`,
        });
      } finally {
        for (const { server } of [target, endpoint]) {
          server.closeAllConnections();
          server.close();
        }
      }
    });
  }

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
    expect(res.message).toContain("gave up after 3 attempt(s)");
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
    expect(res.message).toContain("gave up after 3 attempt(s)");
  });

  it("retries HTTP 502 with exponential backoff", async () => {
    const slept: number[] = [];
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      return calls <= 3
        ? new Response("at capacity", { status: 502 })
        : new Response("<osm/>", { status: 200 });
    }) as unknown as typeof fetch;

    const res = await runQuery("node(1);out;", {
      ...baseOpts,
      timeoutMs: 60_000,
      maxRetries: 3,
      fetchImpl,
      sleep: async (ms) => {
        slept.push(ms);
      },
    });

    expect(res).toEqual({ ok: true, body: "<osm/>" });
    expect(slept).toEqual([2000, 4000, 8000]);
  });

  it("honours Retry-After on HTTP 502", async () => {
    const slept: number[] = [];
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      return calls === 1
        ? new Response("at capacity", {
            status: 502,
            headers: { "Retry-After": "7" },
          })
        : new Response("ok", { status: 200 });
    }) as unknown as typeof fetch;

    await runQuery("node(1);out;", {
      ...baseOpts,
      timeoutMs: 60_000,
      fetchImpl,
      sleep: async (ms) => {
        slept.push(ms);
      },
    });

    expect(slept).toEqual([7000]);
  });

  it("does not retry HTTP 406", async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      return new Response("not acceptable", { status: 406 });
    }) as unknown as typeof fetch;

    const res = await runQuery("node(1);out;", { ...baseOpts, fetchImpl });

    expect(calls).toBe(1);
    expect(res).toMatchObject({ ok: false, kind: "http_error" });
  });

  it("stops retrying once the next wait would exceed the total budget", async (t) => {
    t.mock.timers.enable({ apis: ["Date"] });
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      return new Response("server too busy", { status: 504 });
    }) as unknown as typeof fetch;

    const res = await runQuery("node(1);out;", {
      ...baseOpts,
      timeoutMs: 55_000,
      maxRetries: 3,
      fetchImpl,
      sleep: async (ms) => {
        t.mock.timers.tick(ms);
      },
    });

    // 30s wait fits once; a second one would end past 55s.
    expect(calls).toBe(2);
    expect(res).toMatchObject({ ok: false, kind: "rate_limited" });
  });

  it("gives each retry only the time left in the budget", async (t) => {
    t.mock.timers.enable({ apis: ["Date"] });
    const timeout = t.mock.method(AbortSignal, "timeout");
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      return calls === 1
        ? new Response("at capacity", { status: 502 })
        : new Response("ok", { status: 200 });
    }) as unknown as typeof fetch;

    await runQuery("node(1);out;", {
      ...baseOpts,
      timeoutMs: 10_000,
      fetchImpl,
      sleep: async (ms) => {
        t.mock.timers.tick(ms);
      },
    });

    expect(timeout.mock.calls.map((c) => c.arguments[0])).toEqual([
      10_000, 8_000,
    ]);
  });

  it("does not retry a timeout: the time budget is spent", async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      throw timeoutError();
    }) as unknown as typeof fetch;

    const res = await runQuery("node(1);out;", {
      ...baseOpts,
      fetchImpl,
    });

    expect(calls).toBe(1);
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

  it("names the cause of a network failure", async () => {
    const fetchImpl = (async () => {
      throw new TypeError("fetch failed", {
        cause: { code: "ECONNREFUSED", message: "connect internal.host:80" },
      });
    }) as unknown as typeof fetch;

    const res = await runQuery("node(1);out;", { ...baseOpts, fetchImpl });
    expect(res).toMatchObject({ message: "fetch failed: ECONNREFUSED" });
  });

  it("stops a backoff wait when the caller cancels", async () => {
    const controller = new AbortController();
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      setImmediate(() => controller.abort());
      return new Response("slow down", {
        status: 429,
        headers: { "Retry-After": "30" },
      });
    }) as unknown as typeof fetch;

    const res = await runQuery("node(1);out;", {
      ...baseOpts,
      fetchImpl,
      signal: controller.signal,
    });

    expect(calls).toBe(1);
    expect(res).toMatchObject({ ok: false, kind: "cancelled" });
  });
});
