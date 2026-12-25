import { describe, it } from "node:test";
import { expect } from "expect";
import type { Config } from "../src/config.ts";
import { loadConfig } from "../src/config.ts";
import { Limiter } from "../src/limits.ts";
import type { RunQueryResult } from "../src/overpass.ts";
import { handleOverpassQuery, MAX_RESULT_CHARS } from "../src/tool.ts";
import fixture from "./fixtures/overpass-response.json" with { type: "json" };

const config: Config = {
  endpoint: "https://overpass.example/api/interpreter",
  userAgent: "test/1",
  timeoutMs: 1000,
  maxRetries: 1,
  http: { host: "127.0.0.1", port: 3000, path: "/mcp" },
  limits: {
    maxConcurrent: 0,
    maxQueue: 0,
    maxPerClient: 0,
    ipIntervalMs: 0,
    trustProxy: 0,
  },
};

const okBody = (body: string) => async (): Promise<RunQueryResult> => ({
  ok: true,
  body,
});

describe("handleOverpassQuery", () => {
  it("rejects an empty/whitespace query without calling runQuery", async () => {
    let called = false;
    const res = await handleOverpassQuery(
      { query: "   " },
      {
        config,
        runQuery: async () => {
          called = true;
          return { ok: true, body: "" };
        },
      },
    );
    expect(called).toBe(false);
    expect(res.isError).toBe(true);
    expect(res.content[0]?.text).toMatch(/non-empty/i);
  });

  it("returns the raw body by default", async () => {
    const res = await handleOverpassQuery(
      { query: "node(1);out;" },
      { config, runQuery: okBody("<osm/>") },
    );
    expect(res.isError).toBeUndefined();
    expect(res.content[0]?.text).toBe("<osm/>");
  });

  it("refuses a result over the size limit", async () => {
    const res = await handleOverpassQuery(
      { query: "node(1);out;" },
      { config, runQuery: okBody("x".repeat(MAX_RESULT_CHARS + 1)) },
    );
    expect(res.isError).toBe(true);
    expect(res.content[0]?.text).toMatch(/too large/i);
  });

  it("returns a FeatureCollection when geojson is true", async () => {
    const res = await handleOverpassQuery(
      { query: "node(1);out;", geojson: true },
      { config, runQuery: okBody(JSON.stringify(fixture)) },
    );
    expect(res.isError).toBeUndefined();
    const parsed = JSON.parse(res.content[0]?.text ?? "");
    expect(parsed.type).toBe("FeatureCollection");
    expect(parsed.features.length).toBeGreaterThan(0);
  });

  it("refuses geojson for a response over the conversion limit", async () => {
    const body = JSON.stringify(fixture).padEnd(500_001);
    const res = await handleOverpassQuery(
      { query: "node(1);out;", geojson: true },
      { config, runQuery: okBody(body) },
    );
    expect(res.isError).toBe(true);
    expect(res.content[0]?.text).toMatch(/500001 characters, limit 500000/);
  });

  it("returns an error result with the raw body when geojson conversion fails", async () => {
    const res = await handleOverpassQuery(
      { query: "node(1);out;", geojson: true },
      { config, runQuery: okBody("<osm>not json</osm>") },
    );
    expect(res.isError).toBe(true);
    expect(res.content[0]?.text).toContain("<osm>not json</osm>");
  });

  it("fails geojson on a runtime error remark, keeping the raw body", async () => {
    const body = JSON.stringify({
      ...fixture,
      remark: "runtime error: Query ran out of memory",
    });
    const res = await handleOverpassQuery(
      { query: "node(1);out;", geojson: true },
      { config, runQuery: okBody(body) },
    );
    expect(res.isError).toBe(true);
    expect(res.content[0]?.text).toContain("conversion failed: runtime error");
    expect(res.content[0]?.text).toContain(body);
  });

  it("cuts a very long conversion error message", async () => {
    const body = JSON.stringify({
      elements: [],
      remark: `runtime error: ${"x".repeat(400_000)}`,
    });
    const res = await handleOverpassQuery(
      { query: "q", geojson: true },
      { config, runQuery: okBody(body) },
    );
    expect(res.isError).toBe(true);
    expect(res.content[0]!.text).toContain("GeoJSON conversion failed");
    expect(res.content[0]!.text.length).toBeLessThan(202_000);
  });

  it("converts geojson when the remark is not a runtime error", async () => {
    const body = JSON.stringify({ ...fixture, remark: "runtime remark: ok" });
    const res = await handleOverpassQuery(
      { query: "node(1);out;", geojson: true },
      { config, runQuery: okBody(body) },
    );
    expect(res.isError).toBeUndefined();
  });

  it("returns a raw response with a runtime error remark unmodified", async () => {
    const body = '{"elements":[],"remark":"runtime error: out of memory"}';
    const res = await handleOverpassQuery(
      { query: "node(1);out;" },
      { config, runQuery: okBody(body) },
    );
    expect(res.isError).toBeUndefined();
    expect(res.content[0]?.text).toBe(body);
  });

  it("maps a client error from runQuery to an error result", async () => {
    const res = await handleOverpassQuery(
      { query: "node(1);out;" },
      {
        config,
        runQuery: async (): Promise<RunQueryResult> => ({
          ok: false,
          kind: "rate_limited",
          message: "retries exhausted",
        }),
      },
    );
    expect(res.isError).toBe(true);
    expect(res.content[0]?.text).toContain("rate_limited");
  });

  it("adds GeoJSON for the map to a raw JSON result, with one request", async () => {
    const body = JSON.stringify({
      elements: [{ type: "node", id: 1, lat: 52, lon: 21 }],
    });
    let calls = 0;
    const res = await handleOverpassQuery(
      { query: "q" },
      {
        config: loadConfig({}),
        runQuery: async () => {
          calls++;
          return { ok: true, body };
        },
      },
    );
    expect(calls).toBe(1);
    expect(res.content[0]?.text).toBe(body);
    expect(res._meta?.["osm-overpass-mcp/geojson"]).toMatchObject({
      type: "FeatureCollection",
    });
  });

  it("does not send a collection much larger than its response", async () => {
    const node = (id: number) => ({
      type: "node",
      id,
      lat: 1.2345678901234567,
      lon: 2.345678901234567,
    });
    const nodes = Array.from({ length: 1000 }, (_, i) => 1 + (i % 2));
    const ways = Array.from({ length: 40 }, (_, id) => ({
      type: "way",
      id,
      nodes,
    }));
    const body = JSON.stringify({ elements: [node(1), node(2), ...ways] });
    expect(body.length).toBeLessThan(MAX_RESULT_CHARS);
    const deps = {
      config: {
        ...config,
        endpoint: "http://127.0.0.1/api/interpreter",
        timeoutMs: 10_000,
      },
      runQuery: okBody(body),
    };

    const raw = await handleOverpassQuery({ query: "q" }, deps);
    expect(raw.content[0]?.text).toBe(body);
    expect(raw._meta).toBeUndefined();

    const geojson = await handleOverpassQuery(
      { query: "q", geojson: true },
      deps,
    );
    expect(geojson.isError).toBe(true);
    expect(geojson.content[0]?.text).toMatch(
      /^Result too large \(\d{7} characters, limit 200000\)/,
    );
  });

  it("returns a raw result it cannot draw without map data", async () => {
    for (const body of [
      "<osm/>",
      '{"elements":[{"type":"count","id":0,"tags":{}}]}',
    ]) {
      const res = await handleOverpassQuery(
        { query: "q" },
        {
          config: loadConfig({}),
          runQuery: async () => ({ ok: true, body }),
        },
      );
      expect(res.content[0]?.text).toBe(body);
      expect(res._meta).toBeUndefined();
      expect(res.isError).toBeUndefined();
    }
  });
});

describe("handleOverpassQuery limits", () => {
  const limited = (over: Partial<Config["limits"]>) =>
    new Limiter({ ...config.limits, ...over });

  it("rejects a too-frequent client without calling runQuery", async () => {
    const limiter = limited({ ipIntervalMs: 60_000 });
    let calls = 0;
    const deps = {
      config,
      limiter,
      client: "1.2.3.4",
      runQuery: async (): Promise<RunQueryResult> => {
        calls++;
        return { ok: true, body: "<osm/>" };
      },
    };
    await handleOverpassQuery({ query: "node(1);out;" }, deps);
    const res = await handleOverpassQuery({ query: "node(1);out;" }, deps);
    expect(res.isError).toBe(true);
    expect(res.content[0]?.text).toMatch(/retry in/);
    expect(calls).toBe(1);
  });

  it("runs a second call after the first finishes and passes the remaining budget", async () => {
    const limiter = limited({ maxConcurrent: 1, maxQueue: 1 });
    const budgets: number[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const runQuery = async (
      _q: string,
      opts: { timeoutMs: number },
    ): Promise<RunQueryResult> => {
      budgets.push(opts.timeoutMs);
      if (budgets.length === 1) await gate;
      return { ok: true, body: "<osm/>" };
    };
    const a = handleOverpassQuery(
      { query: "x" },
      { config, limiter, runQuery },
    );
    const b = handleOverpassQuery(
      { query: "x" },
      { config, limiter, runQuery },
    );
    await new Promise((r) => setTimeout(r, 30));
    expect(budgets).toHaveLength(1);
    release();
    expect((await a).isError).toBeUndefined();
    expect((await b).isError).toBeUndefined();
    expect(budgets[1]).toBeLessThan(budgets[0] as number);
  });

  it("frees the slot when runQuery fails", async () => {
    const limiter = limited({ maxConcurrent: 1 });
    const bad = async (): Promise<RunQueryResult> => {
      throw new Error("boom");
    };
    await expect(
      handleOverpassQuery({ query: "x" }, { config, limiter, runQuery: bad }),
    ).rejects.toThrow("boom");
    const res = await handleOverpassQuery(
      { query: "x" },
      { config, limiter, runQuery: okBody("<osm/>") },
    );
    expect(res.isError).toBeUndefined();
  });

  it("answers busy when the queue is full", async () => {
    const limiter = limited({ maxConcurrent: 1 });
    await limiter.acquire(undefined, 1000);
    const res = await handleOverpassQuery(
      { query: "x" },
      { config, limiter, runQuery: okBody("<osm/>") },
    );
    expect(res.isError).toBe(true);
    expect(res.content[0]?.text).toMatch(/busy/i);
  });

  it("keeps the slot until the conversion ends", async () => {
    const limiter = limited({ maxConcurrent: 1 });
    const runQuery = okBody(JSON.stringify(fixture));
    const first = handleOverpassQuery(
      { query: "x", geojson: true },
      { config, limiter, runQuery },
    );
    // Past the query, inside the conversion: a worker takes longer than this.
    await new Promise((r) => setImmediate(r));
    const second = await handleOverpassQuery(
      { query: "x" },
      { config, limiter, runQuery },
    );
    expect(second.content[0]?.text).toMatch(/busy/i);
    expect((await first).isError).toBeUndefined();
    const third = await handleOverpassQuery(
      { query: "x" },
      { config, limiter, runQuery },
    );
    expect(third.isError).toBeUndefined();
  });

  it("gives the conversion only the time left in the call's budget", async () => {
    const res = await handleOverpassQuery(
      { query: "x", geojson: true },
      {
        config,
        runQuery: async () => {
          await new Promise((r) => setTimeout(r, config.timeoutMs));
          return { ok: true, body: JSON.stringify(fixture) };
        },
      },
    );
    expect(res.content[0]?.text).toMatch(/longer than 1 ms/);
  });
});
