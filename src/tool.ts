import { z } from "zod";
import type { Config } from "./config.ts";
import {
  CONVERSION_TIMEOUT_MS,
  convertGeoJson,
  GeoJsonConversionError,
} from "./geojson.ts";
import { LimitedError, type Limiter } from "./limits.ts";
import { MAP_DATA_KEY } from "./map.ts";
import { runQuery as realRunQuery } from "./overpass.ts";

// shortcut: fixed cap, make it configurable if a client needs larger results.
export const MAX_RESULT_CHARS = 200_000;

/**
 * Conversion can be quadratic. At this size ordinary data takes under 2 s, but many copies of a
 * heavily tagged element can take longer.
 */
const MAX_GEOJSON_INPUT_CHARS = 500_000;

export const TOOL_NAME = "overpass_query";
export const TOOL_DESCRIPTION =
  "Run an Overpass QL query against the OpenStreetMap Overpass API and return the result. " +
  "Always start the query with [out:json] and end it with 'out center;', " +
  "unless you need shapes ('out geom;'), a count or CSV. " +
  "Always limit the query to a bounding box (south,west,north,east), at most about 0.5 degrees per side " +
  "(a large city). If you do not know the area, or it is larger, ask the user to narrow it down. " +
  "Set geojson to true to get a GeoJSON FeatureCollection instead of the raw Overpass response; " +
  "geojson requires [out:json] in the query and geometry in the output (e.g. 'out geom;'). " +
  "Clients that support MCP Apps (such as Claude Desktop and claude.ai) already show a result " +
  "to the user as an interactive map: do not draw your own, unless the user asks for one or sees none. " +
  "The map needs no geojson argument, only [out:json] and geometry in the output.";

/** Raw zod shape passed to `registerTool` (the SDK wraps it in `z.object()`). */
export const inputShape = {
  query: z
    .string()
    .describe(
      "The Overpass QL query to execute (the full query text, e.g. '[out:json];nwr[amenity=pharmacy](50.0,19.9,50.1,20.0);out center;').",
    ),
  geojson: z
    .boolean()
    .default(false)
    .describe(
      "false (default) returns the Overpass response verbatim; true converts it to a GeoJSON FeatureCollection and requires [out:json] in the query.",
    ),
};

export interface TextResult {
  /** Index signature so this is assignable to the SDK's `CallToolResult`. */
  [key: string]: unknown;
  content: Array<{ type: "text"; text: string }>;
  /** Seen by the map view, not by the model. */
  _meta?: Record<string, unknown>;
  isError?: boolean;
}

export interface ToolDeps {
  config: Config;
  runQuery?: typeof realRunQuery;
  signal?: AbortSignal;
  /** Set for the HTTP transport when a limit is configured. */
  limiter?: Limiter;
  /** Address of the calling client, for the limiter. */
  client?: string;
}

const text = (body: string, isError = false): TextResult => ({
  content: [{ type: "text", text: body }],
  ...(isError ? { isError: true } : {}),
});

/** A number is the length of a body that was too large to be handed over. */
const result = (body: string | number): TextResult =>
  typeof body === "string" && body.length <= MAX_RESULT_CHARS
    ? text(body)
    : text(
        `Result too large (${typeof body === "string" ? body.length : body} characters, limit ${MAX_RESULT_CHARS}). Narrow the query or limit the output, e.g. 'out 100;'.`,
        true,
      );

/** A raw result, with GeoJSON for the map view when the body allows it. */
const withMap = async (
  body: string,
  convert: (body: string) => Promise<string | number>,
): Promise<TextResult> => {
  const res = result(body);
  if (res.isError) return res;
  try {
    const collection = await convert(body);
    // Too large to send: no map.
    if (typeof collection === "number") return res;
    return { ...res, _meta: { [MAP_DATA_KEY]: JSON.parse(collection) } };
  } catch {
    // The map is optional: no conversion failure may break the raw result.
    return res;
  }
};

/** Handler for the `overpass_query` tool. Pure over its deps so tests can inject a fake `runQuery`. */
export async function handleOverpassQuery(
  input: { query?: string; geojson?: boolean },
  deps: ToolDeps,
): Promise<TextResult> {
  const query = input.query ?? "";
  if (query.trim() === "") {
    return text("A non-empty `query` is required.", true);
  }

  const started = Date.now();
  let release = () => {};
  try {
    if (deps.limiter) {
      release = await deps.limiter.acquire(
        deps.client,
        deps.config.timeoutMs,
        deps.signal,
      );
    }
  } catch (err) {
    if (err instanceof LimitedError) return text(err.message, true);
    throw err;
  }
  // The slot covers the conversion too, so that it bounds the workers.
  try {
    return await answer(query, input.geojson, deps, started);
  } finally {
    release();
  }
}

/** Run the query and shape its response; the caller holds the slot. */
async function answer(
  query: string,
  geojson: boolean | undefined,
  deps: ToolDeps,
  started: number,
): Promise<TextResult> {
  const run = deps.runQuery ?? realRunQuery;
  const { endpoint, userAgent, timeoutMs, maxRetries } = deps.config;
  // Time spent waiting for a slot comes out of the call's budget.
  const res = await run(query, {
    endpoint,
    userAgent,
    timeoutMs: Math.max(1, timeoutMs - (Date.now() - started)),
    maxRetries,
    signal: deps.signal,
  });

  // Conversion gets what is left of the budget, up to its own limit.
  const convert = (body: string) =>
    convertGeoJson(
      body,
      Math.max(
        1,
        Math.min(CONVERSION_TIMEOUT_MS, timeoutMs - (Date.now() - started)),
      ),
      deps.signal,
    );

  if (!res.ok) {
    const detail = res.raw ? `\n\n${res.raw.slice(0, MAX_RESULT_CHARS)}` : "";
    return text(
      `Overpass request failed (${res.kind}): ${res.message}${detail}`,
      true,
    );
  }

  if (geojson) {
    if (res.body.length > MAX_GEOJSON_INPUT_CHARS) {
      return text(
        `Response too large for GeoJSON conversion (${res.body.length} characters, limit ${MAX_GEOJSON_INPUT_CHARS}). Narrow the query, limit the output ('out 100;') or make it smaller: 'out geom;' or 'out center;' instead of 'out body;>;out skel;'.`,
        true,
      );
    }
    try {
      return result(await convert(res.body));
    } catch (err) {
      if (err instanceof GeoJsonConversionError) {
        return text(
          `GeoJSON conversion failed: ${err.message.slice(0, 1_000)}\n\nRaw Overpass response:\n${res.body.slice(0, MAX_RESULT_CHARS)}`,
          true,
        );
      }
      throw err;
    }
  }

  return withMap(res.body, convert);
}
