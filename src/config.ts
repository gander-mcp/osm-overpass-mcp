import { version } from "./version.ts";

export const DEFAULT_ENDPOINT = "https://overpass-api.de/api/interpreter";
const DEFAULT_USER_AGENT = `osm-overpass-mcp/${version} (+https://github.com/gander-mcp/osm-overpass-mcp)`;
// Total budget per tool call: half of Overpass's default 180s query timeout.
// Longer than the MCP TypeScript SDK's 60s default request timeout.
const DEFAULT_TIMEOUT_MS = 90_000;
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
    /** Accepted `Host`/`Origin` hostnames; unset keeps the SDK's loopback default. */
    allowedHosts?: string[];
  };
}

type Env = Record<string, string | undefined>;

function intFromEnv(
  env: Env,
  name: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;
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
      allowedHosts: env.OVERPASS_MCP_ALLOWED_HOSTS
        ? env.OVERPASS_MCP_ALLOWED_HOSTS.split(",")
            .map((name) => name.trim())
            .filter(Boolean)
        : undefined,
    },
  };
}
