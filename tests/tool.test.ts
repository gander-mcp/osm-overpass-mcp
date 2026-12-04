import { describe, it } from "node:test";
import { expect } from "expect";
import type { Config } from "../src/config.ts";
import type { RunQueryResult } from "../src/overpass.ts";
import { handleOverpassQuery } from "../src/tool.ts";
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

  it("returns a FeatureCollection when format is geojson", async () => {
    const res = await handleOverpassQuery(
      { query: "node(1);out;", format: "geojson" },
      { config, runQuery: okBody(JSON.stringify(fixture)) },
    );
    expect(res.isError).toBeUndefined();
    const parsed = JSON.parse(res.content[0]?.text ?? "");
    expect(parsed.type).toBe("FeatureCollection");
    expect(parsed.features.length).toBeGreaterThan(0);
  });

  it("returns an error result with the raw body when geojson conversion fails", async () => {
    const res = await handleOverpassQuery(
      { query: "node(1);out;", format: "geojson" },
      { config, runQuery: okBody("<osm>not json</osm>") },
    );
    expect(res.isError).toBe(true);
    expect(res.content[0]?.text).toContain("<osm>not json</osm>");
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
});
