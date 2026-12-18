// Tests against the local Overpass instance from compose.yaml (Mazovia extract).
// Run by hand with `npm run test:local`; see docs/src/content/docs/testing.md.
// Data updates live, so assert properties, not exact counts or element IDs.
import {
  after as afterAll,
  before as beforeAll,
  describe,
  it,
} from "node:test";
import { Client } from "@modelcontextprotocol/client";
import {
  getDefaultEnvironment,
  StdioClientTransport,
} from "@modelcontextprotocol/client/stdio";
import { expect } from "expect";

const ENDPOINT = "http://localhost:12345/api/interpreter";
const WARSAW = "(52.225,21.000,52.240,21.025)";

const client = new Client({ name: "local", version: "0" });

async function query(ql: string, geojson = false) {
  // The instance can refuse a repeated query text as `duplicate_query` (an HTML
  // page with HTTP 200), so give every run its own server-side timeout.
  const timeout = 100 + Math.floor(Math.random() * 900);
  const res = await client.callTool({
    name: "overpass_query",
    arguments: {
      query: ql.replace("[out:json]", `[out:json][timeout:${timeout}]`),
      geojson,
    },
  });
  const [first] = res.content as Array<{ text: string }>;
  return { isError: res.isError, text: first?.text ?? "" };
}

async function json(ql: string, geojson = false) {
  const { isError, text } = await query(ql, geojson);
  // The text is the failure message, e.g. when the instance is not running.
  if (isError) throw new Error(text);
  return JSON.parse(text);
}

describe("local Overpass instance", () => {
  beforeAll(() =>
    client.connect(
      new StdioClientTransport({
        command: "node",
        args: ["src/index.ts", "--transport", "stdio"],
        stderr: "pipe",
        env: { ...getDefaultEnvironment(), OVERPASS_ENDPOINT: ENDPOINT },
      }),
    ),
  );

  afterAll(() => client.close());

  it("finds pharmacies in central Warsaw", async () => {
    const { elements } = await json(
      `[out:json];nwr[amenity=pharmacy]${WARSAW};out;`,
    );
    expect(elements.length).toBeGreaterThan(0);
  });

  it("runs the query of every example prompt", async () => {
    const { prompts } = await client.listPrompts();
    for (const { name } of prompts) {
      const { messages } = await client.getPrompt({ name });
      const [instruction, ql] = messages.map(
        (message) => (message.content as { text: string }).text,
      );
      const geojson = instruction?.includes("geojson set to true");
      // query() sets its own timeout.
      const result = await json(
        (ql ?? "").replace("[timeout:25]", ""),
        geojson,
      );
      expect((result.elements ?? result.features).length).toBeGreaterThan(0);
    }
  });

  it("returns the Overpass parse report for invalid QL", async () => {
    const { isError, text } = await query("this is not overpass ql");
    expect(isError).toBe(true);
    expect(text).toContain("HTTP 400");
    expect(text).toContain("parse error");
  });

  for (const selector of ["way[building]", "relation[type=multipolygon]"]) {
    it(`converts ${selector} to line or polygon geometry`, async () => {
      const { features } = await json(
        `[out:json];${selector}${WARSAW};out geom 5;`,
        true,
      );
      expect(features.length).toBeGreaterThan(0);
      for (const { geometry } of features) {
        expect(geometry.type).toMatch(/LineString|Polygon/);
      }
    });
  }

  it("reports an exceeded maxsize in the raw remark", async () => {
    const { remark } = await json(`[out:json][maxsize:1];nwr${WARSAW};out;`);
    expect(remark).toMatch(/runtime error/);
  });

  it("fails geojson when the query is aborted", async () => {
    const { isError, text } = await query(
      `[out:json][maxsize:1];nwr${WARSAW};out;`,
      true,
    );
    expect(isError).toBe(true);
    expect(text).toContain("conversion failed: runtime error");
  });
});
