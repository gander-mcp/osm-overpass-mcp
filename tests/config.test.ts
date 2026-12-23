import { describe, it } from "node:test";
import { expect } from "expect";
import { DEFAULT_ENDPOINT, loadConfig } from "../src/config.ts";

describe("loadConfig", () => {
  it("applies defaults when no env vars are set", () => {
    const cfg = loadConfig({});
    expect(cfg.endpoint).toBe(DEFAULT_ENDPOINT);
    expect(cfg.endpoint).toBe("https://overpass-api.de/api/interpreter");
    expect(cfg.userAgent).toContain("osm-overpass-mcp/");
    expect(cfg.timeoutMs).toBe(55_000);
    expect(cfg.maxRetries).toBe(3);
    expect(cfg.http).toEqual({ host: "127.0.0.1", port: 3000, path: "/mcp" });
  });

  it("honors an endpoint override", () => {
    const cfg = loadConfig({
      OVERPASS_ENDPOINT: "https://overpass.kumi.systems/api/interpreter",
    });
    expect(cfg.endpoint).toBe("https://overpass.kumi.systems/api/interpreter");
  });

  it("rejects an unusable endpoint without echoing it", () => {
    for (const value of [
      "https://user:s3cret@overpass.example/api",
      "ftp://overpass.example",
      "overpass.example",
    ]) {
      expect(() => loadConfig({ OVERPASS_ENDPOINT: value })).toThrow(
        /^OVERPASS_ENDPOINT must be an http\(s\) URL without a user name or password$/,
      );
    }
  });

  it("honors user-agent, timeout, retries and http overrides", () => {
    const cfg = loadConfig({
      OVERPASS_USER_AGENT: "my-agent/9",
      OVERPASS_TIMEOUT_MS: "5000",
      OVERPASS_MAX_RETRIES: "0",
      OVERPASS_MCP_HOST: "0.0.0.0",
      OVERPASS_MCP_PORT: "8080",
    });
    expect(cfg.userAgent).toBe("my-agent/9");
    expect(cfg.timeoutMs).toBe(5000);
    expect(cfg.maxRetries).toBe(0);
    expect(cfg.http.host).toBe("0.0.0.0");
    expect(cfg.http.port).toBe(8080);
  });

  it("ignores a bare HOST env var so the default bind stays on loopback", () => {
    const cfg = loadConfig({ HOST: "my-hostname.local" });
    expect(cfg.http.host).toBe("127.0.0.1");
  });

  it("brackets an IPv6 address in the allow list", () => {
    const cfg = loadConfig({
      OVERPASS_MCP_ALLOWED_HOSTS: "::1, [::1], mcp.example.com",
    });
    expect(cfg.http.allowedHosts).toEqual([
      "[::1]",
      "[::1]",
      "mcp.example.com",
    ]);
  });

  it("treats a blank number as unset, not as zero", () => {
    expect(loadConfig({ OVERPASS_MAX_RETRIES: " " }).maxRetries).toBe(3);
  });

  it("treats an allow list with no names as unset", () => {
    const cfg = loadConfig({ OVERPASS_MCP_ALLOWED_HOSTS: " , " });
    expect(cfg.http.allowedHosts).toBeUndefined();
  });

  it("throws naming OVERPASS_TIMEOUT_MS when it is not a positive integer", () => {
    expect(() => loadConfig({ OVERPASS_TIMEOUT_MS: "abc" })).toThrow(
      "OVERPASS_TIMEOUT_MS",
    );
    expect(() => loadConfig({ OVERPASS_TIMEOUT_MS: "0" })).toThrow(
      "OVERPASS_TIMEOUT_MS",
    );
    expect(() => loadConfig({ OVERPASS_TIMEOUT_MS: "-5" })).toThrow(
      "OVERPASS_TIMEOUT_MS",
    );
  });

  it("throws naming OVERPASS_MAX_RETRIES when it is not a non-negative integer", () => {
    expect(() => loadConfig({ OVERPASS_MAX_RETRIES: "abc" })).toThrow(
      "OVERPASS_MAX_RETRIES",
    );
    expect(() => loadConfig({ OVERPASS_MAX_RETRIES: "-1" })).toThrow(
      "OVERPASS_MAX_RETRIES",
    );
  });

  it("rejects numbers above what timers and ports accept", () => {
    expect(() => loadConfig({ OVERPASS_TIMEOUT_MS: "5000000000" })).toThrow(
      "OVERPASS_TIMEOUT_MS",
    );
    expect(() => loadConfig({ OVERPASS_MCP_PORT: "65536" })).toThrow(
      "OVERPASS_MCP_PORT",
    );
  });

  it("throws naming OVERPASS_MCP_PORT when it is not a valid port", () => {
    expect(() => loadConfig({ OVERPASS_MCP_PORT: "not-a-port" })).toThrow(
      "OVERPASS_MCP_PORT",
    );
  });

  it("limits concurrency by default", () => {
    expect(loadConfig({}).limits).toEqual({
      maxConcurrent: 2,
      maxQueue: 16,
      maxPerClient: 4,
      ipIntervalMs: 0,
      trustProxy: 0,
    });
  });

  it("turns the concurrency limit off with 0", () => {
    const { limits } = loadConfig({ OVERPASS_MCP_MAX_CONCURRENT: "0" });
    expect(limits.maxConcurrent).toBe(0);
  });

  it("reads client limits, treating blank as unset", () => {
    const { limits } = loadConfig({
      OVERPASS_MCP_MAX_CONCURRENT: "2",
      OVERPASS_MCP_MAX_QUEUE: " ",
      OVERPASS_MCP_MAX_PER_CLIENT: "0",
      OVERPASS_MCP_IP_INTERVAL_MS: "2000",
      OVERPASS_MCP_TRUST_PROXY: "true",
    });
    expect(limits).toEqual({
      maxConcurrent: 2,
      maxQueue: 16,
      maxPerClient: 0,
      ipIntervalMs: 2000,
      trustProxy: 1,
    });
  });

  it("reads the proxy count, keeping true and false", () => {
    const proxies = (value: string) =>
      loadConfig({ OVERPASS_MCP_TRUST_PROXY: value }).limits.trustProxy;
    expect([
      proxies("2"),
      proxies("true"),
      proxies("false"),
      proxies(" "),
    ]).toEqual([2, 1, 0, 0]);
  });

  for (const [name, value] of [
    ["OVERPASS_MCP_MAX_CONCURRENT", "abc"],
    ["OVERPASS_MCP_MAX_QUEUE", "-1"],
    ["OVERPASS_MCP_MAX_PER_CLIENT", "-1"],
    ["OVERPASS_MCP_IP_INTERVAL_MS", "1.5"],
    ["OVERPASS_MCP_TRUST_PROXY", "yes"],
    ["OVERPASS_MCP_TRUST_PROXY", "-1"],
  ] as const) {
    it(`rejects an invalid ${name}`, () => {
      expect(() => loadConfig({ [name]: value })).toThrow(name);
    });
  }
});
