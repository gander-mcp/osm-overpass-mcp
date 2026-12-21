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

/** Resolve runtime configuration from environment variables, applying documented defaults. */
export function loadConfig(env: Env = process.env): Config {
  return {
    endpoint: env.OVERPASS_ENDPOINT || DEFAULT_ENDPOINT,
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
  };
}
