import type { McpServer } from "@modelcontextprotocol/server";
import { TOOL_NAME } from "./tool.ts";

// Central Warsaw, so the prompts also work on the local Mazovia extract.
const AREA = "(52.225,21.000,52.240,21.025)";

export const PROMPTS = [
  {
    name: "find-pharmacies",
    title: "Find pharmacies",
    // The same request in plain words, for the hello page.
    example:
      "Find pharmacies in central Warsaw and list their names and addresses.",
    geojson: false,
    query: `[out:json][timeout:25];nwr[amenity=pharmacy]${AREA};out center;`,
    task: "List the pharmacies with their names and addresses.",
  },
  {
    name: "map-buildings",
    title: "Buildings as GeoJSON",
    // The same request in plain words, for the hello page.
    example: "Show 20 buildings in central Warsaw as GeoJSON.",
    geojson: true,
    query: `[out:json][timeout:25];way[building]${AREA};out geom 20;`,
    task: "Summarize the returned features and their geometry types.",
  },
  {
    name: "count-restaurants",
    title: "Count restaurants",
    // The same request in plain words, for the hello page.
    example: "How many restaurants are there in central Warsaw?",
    geojson: false,
    query: `[out:json][timeout:25];nwr[amenity=restaurant]${AREA};out count;`,
    task: "Say how many restaurants there are.",
  },
] as const;

export function registerPrompts(server: McpServer): void {
  for (const { name, title, geojson, query, task } of PROMPTS) {
    // The query is a message of its own, so a client can copy it alone.
    const texts = [
      `Call ${TOOL_NAME} with geojson set to ${geojson} and the query from the next message. ${task}`,
      query,
    ];
    server.registerPrompt(
      name,
      { title, description: `${title} in central Warsaw` },
      () => ({
        messages: texts.map((text) => ({
          role: "user",
          content: { type: "text", text },
        })),
      }),
    );
  }
}
