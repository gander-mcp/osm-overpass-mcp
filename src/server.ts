import { McpServer } from "@modelcontextprotocol/server";
import type { Config } from "./config.ts";
import { registerPrompts } from "./prompts.ts";
import {
  handleOverpassQuery,
  inputShape,
  TOOL_DESCRIPTION,
  TOOL_NAME,
} from "./tool.ts";
import { version } from "./version.ts";

/** Build an MCP server exposing the `overpass_query` tool, bound to `config`. */
export function createServer(config: Config): McpServer {
  const server = new McpServer(
    { name: "osm-overpass-mcp", version },
    { capabilities: { tools: {}, prompts: {} } },
  );

  server.registerTool(
    TOOL_NAME,
    { description: TOOL_DESCRIPTION, inputSchema: inputShape },
    async (args, ctx) =>
      handleOverpassQuery(args, { config, signal: ctx.mcpReq.signal }),
  );

  registerPrompts(server);

  return server;
}
