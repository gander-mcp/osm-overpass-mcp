import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, request } from "node:http";
import { type AddressInfo, createConnection } from "node:net";
import { text } from "node:stream/consumers";
import {
  after as afterAll,
  before as beforeAll,
  describe,
  it,
} from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import {
  getDefaultEnvironment,
  StdioClientTransport,
} from "@modelcontextprotocol/client/stdio";
import { expect } from "expect";
import fixture from "./fixtures/overpass-response.json" with { type: "json" };

const BUNDLE = "dist/index.js";

beforeAll(async () => {
  // Build with the real publish script and run it under Node, as `npx` does.
  execFileSync("npm", ["run", "build"]);
});

async function listen(server: ReturnType<typeof createServer>) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return (server.address() as AddressInfo).port;
}

async function freePort(): Promise<number> {
  const srv = createServer();
  const port = await listen(srv);
  srv.close();
  return port;
}

async function waitForHttp(url: URL): Promise<void> {
  for (let i = 0; i < 50; i++) {
    try {
      await fetch(url, { method: "POST" });
      return;
    } catch {
      await sleep(100);
    }
  }
  throw new Error("http server did not start");
}

describe("result map", () => {
  it("links a read-only tool to a view that declares its origins", async () => {
    const client = new Client({ name: "test", version: "0" });
    await client.connect(
      new StdioClientTransport({ command: "node", args: [BUNDLE] }),
    );
    try {
      const [tool] = (await client.listTools()).tools;
      expect(tool?.annotations?.readOnlyHint).toBe(true);
      expect(tool?.description).toContain("do not draw your own");
      expect(tool?.description).toContain("bounding box");
      // Models copy the example, so it must be a query the map can draw.
      expect(JSON.stringify(tool?.inputSchema)).toMatch(
        /\[out:json\];nwr.*out center;/,
      );
      const { resourceUri } = (tool?._meta?.ui ?? {}) as {
        resourceUri: string;
      };
      const [view] = (await client.readResource({ uri: resourceUri })).contents;
      expect(view?.mimeType).toBe("text/html;profile=mcp-app");
      const { csp } = (view?._meta?.ui ?? {}) as {
        csp: { resourceDomains: string[] };
      };
      // Every URL the view loads from must be declared, or the host blocks it.
      const html = (view as { text: string }).text;
      for (const url of html.match(/(?<=(src|href|from) ?=? ?")https:[^"]+/g) ??
        []) {
        if (url.includes("openstreetmap.org/copyright")) continue;
        expect(csp.resourceDomains).toContain(new URL(url).origin);
      }
    } finally {
      await client.close();
    }
  });
});

describe("stdio transport", () => {
  it("lists and reads the version resource", async () => {
    const client = new Client({ name: "test", version: "0" });
    await client.connect(
      new StdioClientTransport({
        command: "node",
        args: [BUNDLE],
        stderr: "pipe",
      }),
    );
    try {
      const uri = "osm-overpass-mcp://version";
      const { version } = JSON.parse(readFileSync("package.json", "utf8"));
      const { resources } = await client.listResources();
      expect(resources).toContainEqual(
        expect.objectContaining({ name: "version", uri }),
      );
      expect((await client.readResource({ uri })).contents).toEqual([
        { uri, mimeType: "text/plain", text: version },
      ]);
      expect(client.getServerVersion()?.version).toBe(version);
    } finally {
      await client.close();
    }
  });

  it("completes the handshake and lists overpass_query over a spawned stdio process", async () => {
    const transport = new StdioClientTransport({
      command: "node",
      args: [BUNDLE, "--transport", "stdio"],
      stderr: "pipe",
    });
    const client = new Client({ name: "test", version: "0" });
    await client.connect(transport);
    try {
      // A successful initialize + tools/list over stdio proves stdout carries
      // only newline-delimited JSON-RPC frames: any stray byte on stdout breaks
      // the transport's parser and this call throws.
      const { tools } = await client.listTools();
      const tool = tools.find((t) => t.name === "overpass_query");
      expect(tool).toBeDefined();
      expect(tool?.description).toContain("[out:json]");
      expect(tool?.inputSchema).toMatchObject({ type: "object" });
      expect(JSON.stringify(tool?.inputSchema)).toContain("query");
    } finally {
      await client.close();
    }
  });

  it("lists the example prompts and returns their text", async () => {
    const client = new Client({ name: "test", version: "0" });
    await client.connect(
      new StdioClientTransport({
        command: "node",
        args: [BUNDLE],
        stderr: "pipe",
      }),
    );
    try {
      const { prompts } = await client.listPrompts();
      expect(prompts.length).toBeGreaterThan(0);
      for (const { name } of prompts) {
        const { messages } = await client.getPrompt({ name });
        expect(JSON.stringify(messages)).toContain("overpass_query");
      }
    } finally {
      await client.close();
    }
  });

  it("writes its startup log to stderr, not stdout", async () => {
    const proc = spawn("node", [BUNDLE, "--transport", "stdio"]);
    const output = Promise.all([text(proc.stdout), text(proc.stderr)]);
    await once(proc.stderr, "data");
    proc.kill();
    const [stdout, stderr] = await output;
    expect(stderr).toContain("serving over stdio");
    expect(stdout).toBe("");
  });
});

describe("overpass_query tool call over stdio", () => {
  interface StubCtx {
    requests: Array<{ method: string; body: string }>;
  }
  type Content = Array<{ type: string; text?: string }>;

  // Drive `overpass_query` through a spawned stdio server whose Overpass
  // endpoint is redirected (via OVERPASS_ENDPOINT) at a local fake that
  // replays `respond`. Proves the whole path end to end without touching the
  // public API.
  async function withStub(
    respond: () => Response,
    env: Record<string, string>,
    body: (client: Client, ctx: StubCtx) => Promise<void>,
  ): Promise<void> {
    const ctx: StubCtx = { requests: [] };
    const stub = createServer(async (req: IncomingMessage, res) => {
      ctx.requests.push({ method: req.method ?? "", body: await text(req) });
      const reply = respond();
      res.writeHead(reply.status, Object.fromEntries(reply.headers));
      res.end(await reply.text());
    });
    const endpoint = `http://127.0.0.1:${await listen(stub)}/api/interpreter`;
    const client = new Client({ name: "test", version: "0" });
    const transport = new StdioClientTransport({
      command: "node",
      args: [BUNDLE, "--transport", "stdio"],
      env: { ...getDefaultEnvironment(), OVERPASS_ENDPOINT: endpoint, ...env },
      stderr: "pipe",
    });
    await client.connect(transport);
    try {
      await body(client, ctx);
    } finally {
      await client.close();
      stub.closeAllConnections();
      stub.close();
    }
  }

  const json = (payload: unknown) =>
    new Response(JSON.stringify(payload), {
      headers: { "Content-Type": "application/json" },
    });

  it("returns the raw Overpass body for a successful call", async () => {
    await withStub(
      () => json(fixture),
      {},
      async (client, ctx) => {
        const res = await client.callTool({
          name: "overpass_query",
          arguments: { query: "node(1);out;" },
        });
        expect(res.isError).toBeFalsy();
        const first = (res.content as Content)[0];
        expect(first?.type).toBe("text");
        expect(first?.text).toBe(JSON.stringify(fixture));
        expect(ctx.requests).toHaveLength(1);
        expect(ctx.requests[0]?.method).toBe("POST");
        expect(ctx.requests[0]?.body).toContain("data=");
      },
    );
  });

  it("converts to a GeoJSON FeatureCollection when geojson is true", async () => {
    await withStub(
      () => json(fixture),
      {},
      async (client) => {
        const res = await client.callTool({
          name: "overpass_query",
          arguments: { query: "node(1);out;", geojson: true },
        });
        expect(res.isError).toBeFalsy();
        const parsed = JSON.parse((res.content as Content)[0]?.text ?? "");
        expect(parsed.type).toBe("FeatureCollection");
        expect(parsed.features.length).toBeGreaterThan(0);
      },
    );
  });

  it("returns an error result for an empty query without hitting the endpoint", async () => {
    await withStub(
      () => json(fixture),
      {},
      async (client, ctx) => {
        const res = await client.callTool({
          name: "overpass_query",
          arguments: { query: "" },
        });
        expect(res.isError).toBe(true);
        expect((res.content as Content)[0]?.text).toMatch(/non-empty/i);
        expect(ctx.requests).toHaveLength(0);
      },
    );
  });

  it("stops retrying when the client cancels the call", async () => {
    await withStub(
      () =>
        new Response("slow down", {
          status: 429,
          headers: { "Retry-After": "1" },
        }),
      {},
      async (client, ctx) => {
        const controller = new AbortController();
        const call = client.callTool(
          { name: "overpass_query", arguments: { query: "node(1);out;" } },
          { signal: controller.signal },
        );
        while (ctx.requests.length === 0) await sleep(10);
        controller.abort();
        await expect(call).rejects.toThrow();
        await sleep(1500);
        expect(ctx.requests).toHaveLength(1);
      },
    );
  });

  it("returns an error result when Overpass rate-limits until retries are exhausted", async () => {
    await withStub(
      () =>
        new Response("slow down", {
          status: 429,
          headers: { "Retry-After": "0" },
        }),
      { OVERPASS_MAX_RETRIES: "1" },
      async (client, ctx) => {
        const res = await client.callTool({
          name: "overpass_query",
          arguments: { query: "node(1);out;" },
        });
        expect(res.isError).toBe(true);
        expect((res.content as Content)[0]?.text).toContain("rate_limited");
        expect(ctx.requests).toHaveLength(2);
      },
    );
  });
});

describe("shutdown", () => {
  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    it(`exits cleanly on ${signal}`, async () => {
      const proc = spawn("node", [BUNDLE]);
      // The startup line is written after the handlers are installed.
      await once(proc.stderr, "data");
      proc.kill(signal);
      const [exitCode] = await once(proc, "close");
      expect(exitCode).toBe(0);
    });
  }
});

describe("http startup log", () => {
  it("does not report success when the port is taken", async () => {
    const busy = createServer();
    const port = await listen(busy);
    try {
      const proc = spawn("node", [BUNDLE, "--transport", "http"], {
        env: {
          ...process.env,
          OVERPASS_MCP_HOST: "127.0.0.1",
          OVERPASS_MCP_PORT: String(port),
        },
      });
      const [stderr, [exitCode]] = await Promise.all([
        text(proc.stderr),
        once(proc, "close"),
      ]);
      expect(exitCode).not.toBe(0);
      expect(stderr).toContain("EADDRINUSE");
      expect(stderr).not.toContain("serving over HTTP");
    } finally {
      busy.close();
    }
  });
});

describe("transport selection", () => {
  for (const args of [["--transport=carrier-pigeon"], ["--trasport", "http"]]) {
    it(`exits non-zero for ${args.join(" ")}`, async () => {
      // A regression would start stdio, which exits 0 once stdin closes.
      const proc = spawn("node", [BUNDLE, ...args]);
      proc.stdin.end();
      const [exitCode] = await once(proc, "close");
      expect(exitCode).toBe(1);
    });
  }

  it("exits non-zero and names the valid transports for an unknown --transport", async () => {
    const proc = spawn("node", [BUNDLE, "--transport", "carrier-pigeon"]);
    const [stderr, [exitCode]] = await Promise.all([
      text(proc.stderr),
      once(proc, "close"),
    ]);
    expect(exitCode).not.toBe(0);
    expect(stderr).toContain("carrier-pigeon");
    expect(stderr).toContain("stdio");
    expect(stderr).toContain("http");
  });
});

describe("http default limits", () => {
  it("runs one call of an address at a time, leaving a slot to others", async () => {
    let active = 0;
    let peak = 0;
    let total = 0;
    const stub = createServer(async (req, res) => {
      total++;
      peak = Math.max(peak, ++active);
      await text(req);
      // Long enough for an unlimited server to pile the calls up.
      await sleep(50);
      active--;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(fixture));
    });
    const stubPort = await listen(stub);
    const port = await freePort();
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      OVERPASS_ENDPOINT: `http://127.0.0.1:${stubPort}/api/interpreter`,
      OVERPASS_MCP_HOST: "127.0.0.1",
      OVERPASS_MCP_PORT: String(port),
    };
    for (const name of [
      "MAX_CONCURRENT",
      "MAX_QUEUE",
      "MAX_PER_CLIENT",
      "IP_INTERVAL_MS",
    ]) {
      delete env[`OVERPASS_MCP_${name}`];
    }
    const proc = spawn("node", [BUNDLE, "--transport", "http"], {
      env,
      stdio: "ignore",
    });
    const url = new URL(`http://127.0.0.1:${port}/mcp`);
    try {
      await waitForHttp(url);
      const calls = Array.from({ length: 20 }, (_, id) => ({
        jsonrpc: "2.0",
        id,
        method: "tools/call",
        params: {
          name: "overpass_query",
          arguments: { query: "node(1);out;" },
        },
      }));
      const reply = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: JSON.stringify(calls),
      });
      const body = await reply.text();
      expect(peak).toBe(1);
      // One address: 1 running and 3 queued; the other 16 are refused.
      expect(total).toBe(4);
      expect(body.match(/calls from your address/g)).toHaveLength(16);
    } finally {
      proc.kill();
      stub.closeAllConnections();
      stub.close();
    }
  });
});

describe("allowed hosts on a non-loopback bind", () => {
  // Spawn the HTTP server on 0.0.0.0 and report the status for given headers.
  async function withHttpServer(
    allowedHosts: string,
    body: (
      status: (headers: Record<string, string>) => Promise<number>,
      port: number,
    ) => Promise<void>,
  ): Promise<void> {
    const port = await freePort();
    const proc = spawn("node", [BUNDLE, "--transport", "http"], {
      env: {
        ...process.env,
        OVERPASS_MCP_HOST: "0.0.0.0",
        OVERPASS_MCP_PORT: String(port),
        OVERPASS_MCP_ALLOWED_HOSTS: allowedHosts,
      },
      stdio: "ignore",
    });
    // `fetch` cannot set `Host`, so use `node:http`.
    const status = (headers: Record<string, string>) =>
      new Promise<number>((resolve, reject) => {
        request({ port, path: "/mcp", method: "POST", headers }, (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        })
          .on("error", reject)
          .end();
      });
    try {
      await waitForHttp(new URL(`http://127.0.0.1:${port}/mcp`));
      await body(status, port);
    } finally {
      proc.kill();
    }
  }

  it("rejects other Host and Origin names", async () => {
    await withHttpServer("localhost, 127.0.0.1", async (status, port) => {
      expect(await status({ Host: "evil.example" })).toBe(403);
      expect(await status({ Origin: "http://evil.example" })).toBe(403);
      expect(await status({ Host: `localhost:${port}` })).not.toBe(403);
    });
  });

  it("accepts only loopback names when no list is set", async () => {
    await withHttpServer("", async (status, port) => {
      expect(await status({ Host: "evil.example" })).toBe(403);
      expect(await status({ Origin: "http://evil.example" })).toBe(403);
      expect(await status({ Host: `localhost:${port}` })).not.toBe(403);
    });
  });

  it("serves a listed public name in place of the loopback ones", async () => {
    await withHttpServer("mcp.example.com", async (status, port) => {
      // 415: past Host validation, stopped at the missing Content-Type.
      expect(await status({ Host: "mcp.example.com" })).toBe(415);
      expect(await status({ Host: `localhost:${port}` })).toBe(403);
    });
  });
});

describe("container healthcheck", () => {
  it("uses the default port for a blank one, as the server does", async () => {
    const env = { ...process.env, OVERPASS_MCP_PORT: " " };
    // Whatever answers, or not, on 3000: the script must not choke on the value.
    const check = spawn("node", ["docker/healthcheck.mjs"], {
      env,
      timeout: 5000,
    });
    const [stderr, [, signal]] = await Promise.all([
      text(check.stderr),
      once(check, "close"),
    ]);
    expect(stderr).toBe("");
    // A signal means the spawn timeout killed a check that never finished.
    expect(signal).toBe(null);
  });

  it("passes with an unbracketed IPv6 address as the allowed name", async () => {
    const port = await freePort();
    const env = {
      ...process.env,
      OVERPASS_MCP_HOST: "127.0.0.1",
      OVERPASS_MCP_PORT: String(port),
      OVERPASS_MCP_ALLOWED_HOSTS: "::1",
    };
    const server = spawn("node", [BUNDLE, "--transport", "http"], {
      env,
      stdio: "ignore",
    });
    try {
      await waitForHttp(new URL(`http://127.0.0.1:${port}/mcp`));
      const check = spawn("node", ["docker/healthcheck.mjs"], { env });
      const [exitCode] = await once(check, "close");
      expect(exitCode).toBe(0);
    } finally {
      server.kill();
    }
  });
});

describe("streamable http transport", () => {
  let proc: ReturnType<typeof spawn>;
  let url: URL;

  beforeAll(async () => {
    const port = await freePort();
    url = new URL(`http://127.0.0.1:${port}/mcp`);
    proc = spawn("node", [BUNDLE, "--transport", "http"], {
      env: {
        ...process.env,
        OVERPASS_MCP_HOST: "127.0.0.1",
        OVERPASS_MCP_PORT: String(port),
      },
      stdio: "ignore",
    });
    await waitForHttp(url);
  });

  afterAll(() => {
    proc?.kill();
  });

  it("aborts the Overpass request when the HTTP client disconnects", async () => {
    // Never answers, so only the server under test can close the connection.
    const stub = createServer();
    const endpoint = `http://127.0.0.1:${await listen(stub)}/api/interpreter`;
    const port = await freePort();
    const server = spawn("node", [BUNDLE, "--transport", "http"], {
      env: {
        ...process.env,
        OVERPASS_MCP_PORT: String(port),
        OVERPASS_ENDPOINT: endpoint,
      },
      stdio: "ignore",
    });
    try {
      const mcp = new URL(`http://127.0.0.1:${port}/mcp`);
      await waitForHttp(mcp);
      const upstream = once(stub, "request");
      const call = request(mcp, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
      }).on("error", () => {});
      call.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: {
            name: "overpass_query",
            arguments: { query: "node(1);out;" },
          },
        }),
      );
      const [, res] = await upstream;
      const closed = once(res, "close", { signal: AbortSignal.timeout(5000) });
      call.destroy();
      await closed;
    } finally {
      server.kill();
      stub.closeAllConnections();
      stub.close();
    }
  });

  it("lists the overpass_query tool over Streamable HTTP on loopback", async () => {
    const client = new Client({ name: "test", version: "0" });
    await client.connect(new StreamableHTTPClientTransport(url));
    try {
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name)).toContain("overpass_query");
    } finally {
      await client.close();
    }
  });
});

describe("hello page", () => {
  let proc: ReturnType<typeof spawn>;
  let port: number;

  beforeAll(async () => {
    port = await freePort();
    proc = spawn("node", [BUNDLE, "--transport", "http"], {
      env: {
        ...process.env,
        OVERPASS_MCP_HOST: "127.0.0.1",
        OVERPASS_MCP_PORT: String(port),
        OVERPASS_MCP_ALLOWED_HOSTS: "127.0.0.1,mcp.example.com",
        OVERPASS_ENDPOINT: "http://internal.invalid/api/interpreter",
      },
      stdio: "ignore",
    });
    await waitForHttp(new URL(`http://127.0.0.1:${port}/mcp`));
  });

  afterAll(() => {
    proc?.kill();
  });

  // `fetch` cannot set `Host`, so use `node:http`.
  const get = (headers: Record<string, string> = {}, path = "/") =>
    new Promise<IncomingMessage>((resolve, reject) => {
      request({ host: "127.0.0.1", port, path, headers }, resolve)
        .on("error", reject)
        .end();
    });

  it("shows how to connect with the URL the client used", async () => {
    const res = await get();
    const page = await text(res);
    const url = `http://127.0.0.1:${port}/mcp`;
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("text/html");
    expect(page).toContain(`claude mcp add --transport http overpass ${url}<`);
    expect(page).not.toContain("add-json");
    expect(page).not.toContain("mcp__");
    for (const part of [
      'class="copy"',
      "overpass_query",
      "geojson",
      "nwr[amenity=pharmacy]",
      `<code>${url}</code>`,
      "<code>/mcp</code>",
      "Find pharmacies open 24/7 in central Warsaw and list their names and addresses.",
      "Show free public toilets in central Warsaw on a map.",
      "How many defibrillators (AED) are there in central Warsaw?",
      "Find Greek restaurants in Warsaw and list their names and addresses.",
      "200,000 characters",
      "queue or reject",
      "No authentication",
      "pass through this server",
      'href="https://gander-mcp.github.io/osm-overpass-mcp/" target="_blank" rel="noopener"',
      'href="https://github.com/gander-mcp/osm-overpass-mcp" target="_blank" rel="noopener"',
    ]) {
      expect(page).toContain(part);
    }
    expect(page).not.toContain("internal.invalid");
    expect(page).not.toMatch(
      /<(img|iframe)\b|<link(?![^>]*href="data:)|<script[^>]*src|url\(|@import/,
    );
  });

  it("uses the same favicon as the docs", async () => {
    const page = await text(await get());
    const icon = /rel="icon" href="data:image\/svg\+xml,([^"]+)"/.exec(
      page,
    )?.[1];
    const docs = readFileSync("docs/public/favicon.svg", "utf8")
      .replace(/<title>.*?<\/title>|<!--.*?-->/gs, "")
      .replace(/\n\s*/g, "");
    expect(decodeURIComponent(icon ?? "")).toBe(docs);
  });

  it("uses https only when the proxy forwards exactly https", async () => {
    for (const [proto, scheme] of [
      ["https", "https"],
      ["HTTPS, http", "http"],
      ["javascript", "http"],
    ] as const) {
      const res = await get({
        Host: "mcp.example.com",
        "X-Forwarded-Proto": proto,
      });
      expect(await text(res)).toContain(
        `overpass ${scheme}://mcp.example.com/mcp<`,
      );
    }
  });

  it("rejects a Host that is not allowed", async () => {
    const res = await get({ Host: "evil.example" });
    res.resume();
    expect(res.statusCode).toBe(403);
  });

  it("answers the health endpoint under the same Host rules", async () => {
    const res = await get({}, "/health");
    expect(res.statusCode).toBe(200);
    expect(await text(res)).toBe("ok");
    const foreign = await get({ Host: "evil.example" }, "/health");
    foreign.resume();
    expect(foreign.statusCode).toBe(403);
  });
});

describe("client limits", () => {
  type Content = Array<{ type: string; text?: string }>;
  const say = (res: { content?: unknown }) =>
    ((res.content as Content)[0]?.text ?? "") as string;

  // An HTTP server in front of a fake Overpass that answers after `delayMs`
  // and records how many requests were in flight at once.
  async function withHttp(
    env: Record<string, string>,
    delayMs: number,
    body: (url: URL, stub: { peak: number; total: number }) => Promise<void>,
  ): Promise<void> {
    const stat = { peak: 0, total: 0 };
    let inflight = 0;
    const stub = createServer(async (req, res) => {
      await text(req);
      stat.total++;
      stat.peak = Math.max(stat.peak, ++inflight);
      await sleep(delayMs);
      inflight--;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(fixture));
    });
    const endpoint = `http://127.0.0.1:${await listen(stub)}/api/interpreter`;
    const port = await freePort();
    const proc = spawn("node", [BUNDLE, "--transport", "http"], {
      env: {
        ...process.env,
        OVERPASS_MCP_HOST: "127.0.0.1",
        OVERPASS_MCP_PORT: String(port),
        OVERPASS_ENDPOINT: endpoint,
        ...env,
      },
      stdio: "ignore",
    });
    const url = new URL(`http://127.0.0.1:${port}/mcp`);
    try {
      await waitForHttp(url);
      await body(url, stat);
    } finally {
      proc.kill();
      stub.closeAllConnections();
      stub.close();
    }
  }

  const connect = async (url: URL) => {
    const client = new Client({ name: "test", version: "0" });
    await client.connect(new StreamableHTTPClientTransport(url));
    return client;
  };
  const call = (client: Client) =>
    client.callTool({
      name: "overpass_query",
      arguments: { query: "node(1);out;" },
    });

  it("rejects a quick second tool call but not the other requests", async () => {
    await withHttp(
      { OVERPASS_MCP_IP_INTERVAL_MS: "60000" },
      0,
      async (url, stub) => {
        const client = await connect(url);
        expect((await call(client)).isError).toBeFalsy();
        const second = await call(client);
        expect(second.isError).toBe(true);
        expect(say(second)).toMatch(/retry in/);
        expect((await client.listTools()).tools).toHaveLength(1);
        expect(stub.total).toBe(1);
        await client.close();
      },
    );
  });

  it("runs one call at a time, queues one and refuses the rest", async () => {
    await withHttp(
      { OVERPASS_MCP_MAX_CONCURRENT: "1", OVERPASS_MCP_MAX_QUEUE: "1" },
      300,
      async (url, stub) => {
        const client = await connect(url);
        const results = await Promise.all([
          call(client),
          call(client),
          call(client),
        ]);
        expect(results.filter((r) => !r.isError)).toHaveLength(2);
        expect(results.filter((r) => /busy/i.test(say(r)))).toHaveLength(1);
        expect(stub.peak).toBe(1);
        await client.close();
      },
    );
  });

  it("refuses a subscription and ends the response", async () => {
    await withHttp({}, 0, async (url) => {
      const version = "2026-07-28";
      const reply = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          "MCP-Protocol-Version": version,
          "Mcp-Method": "subscriptions/listen",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "subscriptions/listen",
          params: {
            notifications: { toolsListChanged: true },
            _meta: {
              "io.modelcontextprotocol/protocolVersion": version,
              "io.modelcontextprotocol/clientCapabilities": {},
              "io.modelcontextprotocol/clientInfo": {
                name: "test",
                version: "0",
              },
            },
          },
        }),
        signal: AbortSignal.timeout(5000),
      });
      expect(await reply.text()).toContain("Subscription limit reached");
    });
  });

  it("closes a connection over the 256th", async () => {
    await withHttp({}, 0, async (url) => {
      const open = () => {
        const socket = createConnection(Number(url.port), url.hostname);
        socket.on("error", () => {});
        socket.resume();
        return socket;
      };
      const sockets = Array.from({ length: 256 }, open);
      try {
        await Promise.all(sockets.map((s) => once(s, "connect")));
        const extra = open();
        sockets.push(extra);
        // Well before the request timeout would close it anyway.
        await once(extra, "close", { signal: AbortSignal.timeout(5000) });
        expect(sockets[1]?.destroyed).toBe(false);
      } finally {
        for (const socket of sockets) socket.destroy();
      }
    });
  });

  it("answers 413 to a body over 256 KiB", async () => {
    await withHttp({}, 0, async (url) => {
      const reply = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify("x".repeat(256 * 1024)),
      });
      expect(reply.status).toBe(413);
    });
  });

  it("closes a half-sent request but still answers a slow call", async () => {
    await withHttp({}, 33_000, async (url) => {
      const client = await connect(url);
      const slow = call(client);
      const socket = createConnection(Number(url.port), url.hostname);
      socket.on("error", () => {});
      socket.resume();
      const started = Date.now();
      socket.write("POST /mcp HTTP/1.1\r\nHost: localhost\r\n");
      await once(socket, "close");
      expect(Date.now() - started).toBeGreaterThan(29_000);
      expect(Date.now() - started).toBeLessThan(33_000);
      expect((await slow).isError).toBeFalsy();
      await client.close();
    });
  });

  const toolCall = {
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: "overpass_query", arguments: { query: "node(1);out;" } },
  };

  it("refuses a batch that cancels its own request", async () => {
    await withHttp({}, 0, async (url, stub) => {
      const reply = await fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify([
          toolCall,
          {
            jsonrpc: "2.0",
            method: "notifications/cancelled",
            params: { requestId: 1 },
          },
        ]),
        signal: AbortSignal.timeout(5000),
      });
      expect(reply.status).toBe(400);
      expect(await reply.text()).toContain("must not cancel");
      expect(stub.total).toBe(0);
    });
  });

  it("behind a proxy, caps a client's requests until its connection drops", async () => {
    const env = { OVERPASS_MCP_TRUST_PROXY: "1" };
    await withHttp(env, 5000, async (url, stub) => {
      const status = async (client: string) => {
        const reply = await fetch(new URL("/health", url), {
          headers: { "x-forwarded-for": client },
          signal: AbortSignal.timeout(5000),
        });
        await reply.text();
        return reply.status;
      };
      const head = `Host: 127.0.0.1:${url.port}\r\nX-Forwarded-For: 203.0.113.9\r\n`;
      const body = JSON.stringify(toolCall);
      const socket = createConnection(Number(url.port), url.hostname);
      socket.on("error", () => {});
      socket.resume();
      try {
        // A slow call, and behind it 31 requests whose answers wait for their turn.
        socket.write(
          `POST /mcp HTTP/1.1\r\n${head}` +
            "Content-Type: application/json\r\n" +
            "Accept: application/json, text/event-stream\r\n" +
            `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}` +
            `GET /health HTTP/1.1\r\n${head}\r\n`.repeat(31),
        );
        // All of them arrived at once, so they are counted once the call runs.
        for (let i = 0; i < 50 && stub.total === 0; i++) await sleep(100);
        expect(await status("203.0.113.9")).toBe(429);
        expect(await status("198.51.100.4")).toBe(200);
        socket.destroy();
        // The server learns of the disconnect a moment later.
        for (let i = 0; i < 50; i++) {
          if ((await status("203.0.113.9")) === 200) break;
          await sleep(100);
        }
        expect(await status("203.0.113.9")).toBe(200);
      } finally {
        socket.destroy();
      }
    });
  });

  it("does not limit stdio", async () => {
    const stub = createServer(async (req, res) => {
      await text(req);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(fixture));
    });
    const endpoint = `http://127.0.0.1:${await listen(stub)}/api/interpreter`;
    const client = new Client({ name: "test", version: "0" });
    await client.connect(
      new StdioClientTransport({
        command: "node",
        args: [BUNDLE, "--transport", "stdio"],
        env: {
          ...getDefaultEnvironment(),
          OVERPASS_ENDPOINT: endpoint,
          OVERPASS_MCP_IP_INTERVAL_MS: "60000",
          OVERPASS_MCP_MAX_CONCURRENT: "1",
        },
        stderr: "pipe",
      }),
    );
    try {
      expect((await call(client)).isError).toBeFalsy();
      expect((await call(client)).isError).toBeFalsy();
    } finally {
      await client.close();
      stub.closeAllConnections();
      stub.close();
    }
  });
});
