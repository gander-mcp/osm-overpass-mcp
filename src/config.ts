import { isIPv6 } from "node:net";
import { version } from "./version.ts";

export const DEFAULT_ENDPOINT = "https://overpass-api.de/api/interpreter";
const DEFAULT_USER_AGENT = `osm-overpass-mcp/${version} (+https://github.com/gander-mcp/osm-overpass-mcp)`;
// Total budget per tool call. Below the 60s after which many MCP clients give up,
// so the caller gets our error instead of its own timeout.
const DEFAULT_TIMEOUT_MS = 55_000;
const DEFAULT_MAX_RETRIES = 3;
/** Largest delay Node timers accept. */
const MAX_TIMER_MS = 2_147_483_647;
const MAX_LIMIT = 1_000_000;
const DEFAULT_HTTP = { host: "127.0.0.1", port: 3000, path: "/mcp" } as const;

export interface Config {
  endpoint: string;
  userAgent: string;
  timeoutMs: number;
  maxRetries: number;
  http: {
    host: string;
    port: number;
    path: string;
    /** Accepted `Host`/`Origin` hostnames; unset means the loopback names only. */
    allowedHosts?: string[];
  };
  /** HTTP client limits; 0 means off. */
  limits: {
    /** Tool calls running against Overpass at once, across all clients. */
    maxConcurrent: number;
    /** Calls allowed to wait for a free slot. */
    maxQueue: number;
    /** Calls of one client address running or waiting at once. */
    maxPerClient: number;
    /** Minimum time between accepted calls of one client address. */
    ipIntervalMs: number;
    /** Proxies in front of the server; the client is that many entries from the right of `X-Forwarded-For`. */
    trustProxy: number;
  };
}

type Env = Record<string, string | undefined>;

/** A comma-separated list; `undefined` when it names nothing. */
function listFromEnv(raw = ""): string[] | undefined {
  const items = raw
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  return items.length ? items : undefined;
}

function intFromEnv(
  env: Env,
  name: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = env[name];
  // `Number(" ")` is 0, so a blank value counts as unset.
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new Error(
      `${name} must be an integer from ${min} to ${max}, got ${JSON.stringify(raw)}`,
    );
  }
  return n;
}

/** Rejects a URL `fetch` cannot use; the value is not echoed, it may hold a password. */
function endpointFromEnv(raw: string): string {
  const url = URL.parse(raw);
  if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password) {
    throw new Error(
      "OVERPASS_ENDPOINT must be an http(s) URL without a user name or password",
    );
  }
  return raw;
}

/** A proxy count; `true` and `false` are kept as 1 and 0. */
function proxiesFromEnv(env: Env, name: string): number {
  const raw = env[name]?.trim().toLowerCase();
  if (raw === "true") return 1;
  if (raw === "false") return 0;
  return intFromEnv(env, name, 0, 0, 10);
}

/** Resolve runtime configuration from environment variables, applying documented defaults. */
export function loadConfig(env: Env = process.env): Config {
  return {
    endpoint: endpointFromEnv(env.OVERPASS_ENDPOINT || DEFAULT_ENDPOINT),
    userAgent: env.OVERPASS_USER_AGENT || DEFAULT_USER_AGENT,
    timeoutMs: intFromEnv(
      env,
      "OVERPASS_TIMEOUT_MS",
      DEFAULT_TIMEOUT_MS,
      1,
      MAX_TIMER_MS,
    ),
    maxRetries: intFromEnv(
      env,
      "OVERPASS_MAX_RETRIES",
      DEFAULT_MAX_RETRIES,
      0,
      Number.MAX_SAFE_INTEGER,
    ),
    http: {
      // Namespaced to avoid the common `HOST`/`PORT` env vars (many systems set `HOST`
      // to the machine hostname, which would silently move the bind off loopback).
      host: env.OVERPASS_MCP_HOST || DEFAULT_HTTP.host,
      port: intFromEnv(env, "OVERPASS_MCP_PORT", DEFAULT_HTTP.port, 1, 65_535),
      path: DEFAULT_HTTP.path,
      // `Host` and `Origin` carry an IPv6 address in brackets.
      allowedHosts: listFromEnv(env.OVERPASS_MCP_ALLOWED_HOSTS)?.map((name) =>
        isIPv6(name) ? `[${name}]` : name,
      ),
    },
    limits: {
      maxConcurrent: intFromEnv(
        env,
        "OVERPASS_MCP_MAX_CONCURRENT",
        2,
        0,
        MAX_LIMIT,
      ),
      maxQueue: intFromEnv(env, "OVERPASS_MCP_MAX_QUEUE", 16, 0, MAX_LIMIT),
      maxPerClient: intFromEnv(
        env,
        "OVERPASS_MCP_MAX_PER_CLIENT",
        4,
        0,
        MAX_LIMIT,
      ),
      ipIntervalMs: intFromEnv(
        env,
        "OVERPASS_MCP_IP_INTERVAL_MS",
        0,
        0,
        MAX_TIMER_MS,
      ),
      trustProxy: proxiesFromEnv(env, "OVERPASS_MCP_TRUST_PROXY"),
    },
  };
}
