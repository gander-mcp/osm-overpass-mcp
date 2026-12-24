import { describe, it } from "node:test";
import { expect } from "expect";
import * as fc from "fast-check";
import { loadConfig } from "../../src/config.ts";

const value = fc.oneof(
  fc.string(),
  fc.integer().map(String),
  fc.double().map(String),
  fc.nat({ max: 20 }).map(String),
  fc.constantFrom("", " ", "true", "false", "::1", "https://example.org/api"),
);
const env = fc.record(
  Object.fromEntries(
    [
      "OVERPASS_ENDPOINT",
      "OVERPASS_TIMEOUT_MS",
      "OVERPASS_MAX_RETRIES",
      "OVERPASS_MCP_PORT",
      "OVERPASS_MCP_ALLOWED_HOSTS",
      "OVERPASS_MCP_MAX_CONCURRENT",
      "OVERPASS_MCP_MAX_QUEUE",
      "OVERPASS_MCP_MAX_PER_CLIENT",
      "OVERPASS_MCP_IP_INTERVAL_MS",
      "OVERPASS_MCP_TRUST_PROXY",
    ].map((name) => [name, value]),
  ),
  { requiredKeys: [] },
);

function expectInt(n: number, min: number, max: number) {
  expect(Number.isInteger(n)).toBe(true);
  expect(n).toBeGreaterThanOrEqual(min);
  expect(n).toBeLessThanOrEqual(max);
}

describe("loadConfig properties", () => {
  it("gives values within limits, or an error that names the variable", async () => {
    await fc.assert(
      fc.property(env, (e) => {
        let config: ReturnType<typeof loadConfig>;
        try {
          config = loadConfig(e);
        } catch (err) {
          expect((err as Error).message).toMatch(/^OVERPASS_\w+ must be /);
          return;
        }
        const { limits } = config;
        expect(new URL(config.endpoint).protocol).toMatch(/^https?:$/);
        expectInt(config.timeoutMs, 1, 2 ** 31 - 1);
        expectInt(config.maxRetries, 0, Number.MAX_SAFE_INTEGER);
        expectInt(config.http.port, 1, 65_535);
        expectInt(limits.maxConcurrent, 0, 1_000_000);
        expectInt(limits.maxQueue, 0, 1_000_000);
        expectInt(limits.maxPerClient, 0, 1_000_000);
        expectInt(limits.ipIntervalMs, 0, 2 ** 31 - 1);
        expectInt(limits.trustProxy, 0, 10);
      }),
    );
  });
});
