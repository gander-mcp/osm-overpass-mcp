#!/usr/bin/env node
import { serve } from "@hono/node-server";
import { createMcpHonoApp } from "@modelcontextprotocol/hono";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { loadConfig } from "./config.ts";
import { createServer } from "./server.ts";

const TRANSPORTS = ["stdio", "http"] as const;
type Transport = (typeof TRANSPORTS)[number];

function parseTransport(argv: string[]): Transport {
  const idx = argv.indexOf("--transport");
  const value = idx >= 0 ? argv[idx + 1] : "stdio";
  if (value === "stdio" || value === "http") return value;
  console.error(
    `Unknown --transport ${JSON.stringify(value ?? "")}; valid choices: ${TRANSPORTS.join(", ")}`,
  );
  process.exit(1);
}

function main() {
  const transport = parseTransport(process.argv.slice(2));
  const config = loadConfig();

  if (transport === "stdio") {
    serveStdio(() => createServer(config));
    console.error("osm-overpass-mcp: serving over stdio");
    return;
  }

  const { host, port, path } = config.http;
  const handler = createMcpHandler(() => createServer(config));
  const app = createMcpHonoApp({ host });
  app.all(path, (c) => handler.fetch(c.req.raw));
  serve({ fetch: app.fetch, hostname: host, port });
  console.error(
    `osm-overpass-mcp: serving over HTTP at http://${host}:${port}${path}`,
  );
}

main();
