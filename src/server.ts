import { McpServer } from "@modelcontextprotocol/server";
import type { Config } from "./config.ts";
import { clientAddress, type Limiter } from "./limits.ts";
import { MAP_HTML, MAP_META, MAP_MIME_TYPE, MAP_URI } from "./map.ts";
import { registerPrompts } from "./prompts.ts";
import {
  handleOverpassQuery,
  inputShape,
  TOOL_DESCRIPTION,
  TOOL_NAME,
} from "./tool.ts";
import { version } from "./version.ts";

/** Build an MCP server exposing the `overpass_query` tool, bound to `config`. */
export function createServer(config: Config, limiter?: Limiter): McpServer {
  const server = new McpServer(
    { name: "osm-overpass-mcp", version },
    { capabilities: { tools: {}, prompts: {}, resources: {} } },
  );

  server.registerTool(
    TOOL_NAME,
    {
      description: TOOL_DESCRIPTION,
      inputSchema: inputShape,
      annotations: { readOnlyHint: true },
      _meta: { ui: { resourceUri: MAP_URI } },
    },
    async (args, ctx) =>
      handleOverpassQuery(args, {
        config,
        limiter,
        client: clientAddress.getStore(),
        signal: ctx.mcpReq.signal,
      }),
  );

  server.registerResource(
    "result-map",
    MAP_URI,
    { title: "Overpass result map", mimeType: MAP_MIME_TYPE },
    async () => ({
      contents: [
        {
          uri: MAP_URI,
          mimeType: MAP_MIME_TYPE,
          text: MAP_HTML,
          _meta: MAP_META,
        },
      ],
    }),
  );

  const versionUri = "osm-overpass-mcp://version";
  server.registerResource(
    "version",
    versionUri,
    { title: "Server version", mimeType: "text/plain" },
    async () => ({
      contents: [{ uri: versionUri, mimeType: "text/plain", text: version }],
    }),
  );

  registerPrompts(server);

  return server;
}
