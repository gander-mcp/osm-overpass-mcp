import type { McpServer } from "@modelcontextprotocol/server";
import { TOOL_NAME } from "./tool.ts";

// Central Warsaw, so the prompts also work on the local Mazovia extract.
const AREA = "(52.215,20.985,52.245,21.035)";
// Rare cuisines need the whole city to give more than a few places.
const WARSAW = "(52.09,20.85,52.37,21.28)";

export const PROMPTS = [
  {
    name: "find-pharmacies",
    title: "Find pharmacies",
    // The same request in plain words, for the hello page.
    example:
      "Find pharmacies open 24/7 in central Warsaw and list their names and addresses.",
    geojson: false,
    query: `[out:json][timeout:25];nwr[amenity=pharmacy][opening_hours="24/7"]${AREA};out center;`,
    task: "List the pharmacies with their names and addresses.",
  },
  {
    name: "find-toilets",
    title: "Find free toilets",
    // The same request in plain words, for the hello page.
    example: "Show free public toilets in central Warsaw on a map.",
    geojson: false,
    query: `[out:json][timeout:25];nwr[amenity=toilets][fee=no][access!~"^(private|customers|no)$"]${AREA};out center;`,
    task: "Say how many free toilets there are and where they are.",
  },
  {
    name: "count-aed",
    title: "Count defibrillators",
    // The same request in plain words, for the hello page.
    example: "How many defibrillators (AED) are there in central Warsaw?",
    geojson: false,
    query: `[out:json][timeout:25];nwr[emergency=defibrillator]${AREA};out count;`,
    task: "Say how many defibrillators there are.",
  },
  {
    name: "find-greek-restaurants",
    title: "Find Greek restaurants",
    // The same request in plain words, for the hello page.
    example:
      "Find Greek restaurants in Warsaw and list their names and addresses.",
    geojson: false,
    query: `[out:json][timeout:25];nwr[amenity~"^(restaurant|fast_food)$"][cuisine~"greek"]${WARSAW};out center;`,
    task: "List the places with their names and addresses.",
  },
] as const;

export function registerPrompts(server: McpServer): void {
  for (const { name, title, example, geojson, query, task } of PROMPTS) {
    // The query is a message of its own, so a client can copy it alone.
    const texts = [
      `Call ${TOOL_NAME} with geojson set to ${geojson} and the query from the next message. ${task}`,
      query,
    ];
    server.registerPrompt(name, { title, description: example }, () => ({
      messages: texts.map((text) => ({
        role: "user",
        content: { type: "text", text },
      })),
    }));
  }
}
