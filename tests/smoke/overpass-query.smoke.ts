// Live smoke test: hits the real public Overpass API. Not part of `npm test`
// (filename has no `.test`/`.spec`, so the runner skips it). Run explicitly with
// `npm run test:smoke`, or via the scheduled `smoke.yml` workflow. Network
// required; failures here are non-blocking and usually mean the public endpoint
// is down or slow, not a regression in this repo.
//
// The server already retries HTTP 504 ("server too busy") with backoff (see
// RETRYABLE_STATUS in src/overpass.ts). OVERPASS_MAX_RETRIES is capped below
// so a single worst case (one retry, DEFAULT_BACKOFF_MS backoff) still fits
// within NETWORK_TIMEOUT_MS; if the endpoint is down for that whole window,
// soft-fail below rather than flake the CI job.
import { execFileSync } from "node:child_process";
import { before as beforeAll, describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/client";
import {
  getDefaultEnvironment,
  StdioClientTransport,
} from "@modelcontextprotocol/client/stdio";
import { expect } from "expect";

const BUNDLE = "dist/index.js";
const NETWORK_TIMEOUT_MS = 90_000;

function isRetryableOverpassFailure(text: string): boolean {
  return /Overpass request failed \(rate_limited\)/.test(text);
}

beforeAll(async () => {
  // Build with the real publish script and run it under Node, as `npx` does.
  execFileSync("npm", ["run", "build"]);
});

describe("live Overpass smoke", () => {
  it("runs a small bounded query against the real endpoint and returns a result", {
    timeout: NETWORK_TIMEOUT_MS,
  }, async () => {
    const client = new Client({ name: "smoke", version: "0" });
    await client.connect(
      new StdioClientTransport({
        command: "node",
        args: [BUNDLE, "--transport", "stdio"],
        stderr: "pipe",
        env: { ...getDefaultEnvironment(), OVERPASS_MAX_RETRIES: "1" },
      }),
    );
    try {
      const res = await client.callTool({
        name: "overpass_query",
        arguments: {
          query: "node[amenity=drinking_water](50.06,19.93,50.07,19.94);out 1;",
        },
      });
      const first = (res.content as Array<{ type: string; text?: string }>)[0];
      const text = first?.text ?? "";
      if (res.isError && isRetryableOverpassFailure(text)) {
        console.warn(
          "Skipping: Overpass API still unavailable after retries:",
          text,
        );
        return;
      }
      if (res.isError) {
        console.error("overpass_query returned an error:", text);
      }
      expect(res.isError).toBeFalsy();
      expect(first?.type).toBe("text");
      expect(text.length).toBeGreaterThan(0);
    } finally {
      await client.close();
    }
  });
});
