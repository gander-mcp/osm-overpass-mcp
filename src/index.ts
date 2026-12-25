#!/usr/bin/env node
import { parseArgs } from "node:util";
import { type HttpBindings, serve } from "@hono/node-server";
import { getConnInfo } from "@hono/node-server/conninfo";
import { createMcpHonoApp } from "@modelcontextprotocol/hono";
import {
  createMcpHandler,
  localhostAllowedHostnames,
} from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { loadConfig } from "./config.ts";
import { landingPage } from "./landing.ts";
import {
  cancelsOwnRequest,
  capConnections,
  capRequests,
  clientAddress,
  Limiter,
  resolveClient,
} from "./limits.ts";
import { createServer } from "./server.ts";

const TRANSPORTS = ["stdio", "http"] as const;
type Transport = (typeof TRANSPORTS)[number];

/** Far above what an Overpass query needs; large polygon filters pass 64 KiB. */
const MAX_REQUEST_BODY_BYTES = 256 * 1024;
const MAX_CONNECTIONS = 256;
const REQUEST_TIMEOUT_MS = 30_000;
/** The largest delay a timer takes; a longer one fires at once. */
const MAX_TIMER_MS = 2 ** 31 - 1;

function parseTransport(args: string[]): Transport {
  let problem: string;
  try {
    // Strict: unknown flags and stray arguments throw.
    const { transport } = parseArgs({
      args,
      options: { transport: { type: "string", default: "stdio" } },
    }).values;
    if (transport === "stdio" || transport === "http") return transport;
    problem = `Unknown --transport ${JSON.stringify(transport)}`;
  } catch (err) {
    problem = (err as Error).message;
  }
  console.error(`${problem}; valid transports: ${TRANSPORTS.join(", ")}`);
  process.exit(1);
}

function main() {
  // As PID 1 in a container, Node ignores SIGTERM and SIGINT unless they are handled.
  for (const signal of ["SIGTERM", "SIGINT"]) {
    process.once(signal, () => process.exit());
  }

  const transport = parseTransport(process.argv.slice(2));
  const config = loadConfig();

  if (transport === "stdio") {
    serveStdio(() => createServer(config));
    console.error("osm-overpass-mcp: serving over stdio");
    return;
  }

  const { host, port, path, allowedHosts } = config.http;
  const { limits } = config;
  const limiter =
    limits.maxConcurrent > 0 ||
    limits.maxPerClient > 0 ||
    limits.ipIntervalMs > 0
      ? new Limiter(limits)
      : undefined;
  const handler = createMcpHandler(() => createServer(config, limiter), {
    maxRequestBodySize: MAX_REQUEST_BODY_BYTES,
    // The server publishes no change events, so a stream would only be held open.
    maxSubscriptions: 0,
  });
  // Always pass a list: the SDK validates nothing on a non-loopback bind otherwise.
  const allowed = allowedHosts ?? localhostAllowedHostnames();
  const app = createMcpHonoApp({
    host,
    allowedHosts: allowed,
    allowedOrigins: allowed,
    maxRequestBodySize: MAX_REQUEST_BODY_BYTES,
  });
  // A response that never ends would hold its connection forever. The margin over the
  // time limit is for a slow request body.
  const deadlineMs = Math.min(
    config.timeoutMs + REQUEST_TIMEOUT_MS,
    MAX_TIMER_MS,
  );
  app.all(path, (c) => {
    const { outgoing } = c.env as HttpBindings;
    const deadline = setTimeout(() => outgoing.destroy(), deadlineMs);
    outgoing.once("close", () => clearTimeout(deadline));
    // The SDK never answers a cancelled request, so the response would stay open.
    if (cancelsOwnRequest((c.var as { parsedBody?: unknown }).parsedBody)) {
      const message = "Bad Request: a batch must not cancel its own request";
      return c.json(
        { jsonrpc: "2.0", error: { code: -32600, message }, id: null },
        400,
      );
    }
    const client = resolveClient(
      getConnInfo(c).remote.address,
      c.req.header("x-forwarded-for"),
      limits.trustProxy,
    );
    return clientAddress.run(client, () => handler.fetch(c.req.raw));
  });
  app.get("/health", (c) => c.text("ok"));
  app.get("/", (c) => {
    // A TLS proxy forwards plain HTTP, so only this header tells the public scheme.
    const https = c.req.header("x-forwarded-proto") === "https";
    const url = `${https ? "https" : "http"}://${new URL(c.req.url).host}${path}`;
    return c.html(landingPage(url));
  });
  // Logs only once the port is open: a taken port must not report success.
  const server = serve(
    {
      fetch: capRequests(app.fetch, limits.trustProxy),
      hostname: host,
      port,
      serverOptions: {
        requestTimeout: REQUEST_TIMEOUT_MS,
        // The default 30 s check would let a stalled request live twice as long.
        connectionsCheckingInterval: 1_000,
      },
    },
    () => {
      const name = host.includes(":") ? `[${host}]` : host;
      console.error(
        `osm-overpass-mcp: serving over HTTP at http://${name}:${port}${path}`,
      );
    },
  );
  server.maxConnections = MAX_CONNECTIONS;
  capConnections(server, limits.trustProxy);
}

main();
