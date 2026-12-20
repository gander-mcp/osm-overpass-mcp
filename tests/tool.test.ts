import { describe, it } from "node:test";
import { expect } from "expect";
import type { Config } from "../src/config.ts";
import { loadConfig } from "../src/config.ts";
import type { RunQueryResult } from "../src/overpass.ts";
import { handleOverpassQuery, MAX_RESULT_CHARS } from "../src/tool.ts";
import fixture from "./fixtures/overpass-response.json" with { type: "json" };

const config: Config = {
  endpoint: "https://overpass.example/api/interpreter",
  userAgent: "test/1",
  timeoutMs: 1000,
  maxRetries: 1,
  http: { host: "127.0.0.1", port: 3000, path: "/mcp" },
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
