import { z } from "zod";
import type { Config } from "./config.ts";
import { GeoJsonConversionError, toGeoJson } from "./geojson.ts";
import { runQuery as realRunQuery } from "./overpass.ts";

export const TOOL_NAME = "overpass_query";
export const TOOL_DESCRIPTION =
  "Run an Overpass QL query against the OpenStreetMap Overpass API and return the result. " +
  "Set format to 'geojson' to get a GeoJSON FeatureCollection instead of the raw Overpass response.";

/** Raw zod shape passed to `registerTool` (the SDK wraps it in `z.object()`). */
export const inputShape = {
  query: z
    .string()
    .describe(
      "The Overpass QL query to execute (the full query text, e.g. 'node[amenity=pharmacy](50.0,19.9,50.1,20.0);out;').",
    ),
  format: z
    .enum(["raw", "geojson"])
    .default("raw")
    .describe(
      "'raw' (default) returns the Overpass response verbatim; 'geojson' converts it to a GeoJSON FeatureCollection.",
    ),
};

export const inputSchema = z.object(inputShape);

export type OverpassToolInput = z.infer<typeof inputSchema>;

export interface TextResult {
  /** Index signature so this is assignable to the SDK's `CallToolResult`. */
  [key: string]: unknown;
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
}

export interface ToolDeps {
  config: Config;
  runQuery?: typeof realRunQuery;
}

const text = (body: string, isError = false): TextResult => ({
  content: [{ type: "text", text: body }],
  ...(isError ? { isError: true } : {}),
});

/** Handler for the `overpass_query` tool. Pure over its deps so tests can inject a fake `runQuery`. */
export async function handleOverpassQuery(
  input: { query?: string; format?: "raw" | "geojson" },
  deps: ToolDeps,
): Promise<TextResult> {
  const query = input.query ?? "";
  if (query.trim() === "") {
    return text("A non-empty `query` is required.", true);
  }

  const run = deps.runQuery ?? realRunQuery;
  const { endpoint, userAgent, timeoutMs, maxRetries } = deps.config;
  const res = await run(query, { endpoint, userAgent, timeoutMs, maxRetries });

  if (!res.ok) {
    const detail = res.raw ? `\n\n${res.raw}` : "";
    return text(
      `Overpass request failed (${res.kind}): ${res.message}${detail}`,
      true,
    );
  }

  if ((input.format ?? "raw") === "geojson") {
    try {
      return text(JSON.stringify(toGeoJson(res.body)));
    } catch (err) {
      if (err instanceof GeoJsonConversionError) {
        return text(
          `GeoJSON conversion failed: ${err.message}\n\nRaw Overpass response:\n${res.body}`,
          true,
        );
      }
      throw err;
    }
  }

  return text(res.body);
}
