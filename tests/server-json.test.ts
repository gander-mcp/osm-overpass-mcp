import { describe, it } from "node:test";
import { expect } from "expect";
import pkg from "../package.json" with { type: "json" };
import server from "../server.json" with { type: "json" };

describe("server.json", () => {
  it("has the name the npm package claims", () => {
    expect(server.name).toBe(pkg.mcpName);
  });

  it("describes the released npm package", () => {
    expect(server.version).toBe(pkg.version);
    expect(server.packages).toMatchObject([
      { identifier: pkg.name, version: pkg.version },
    ]);
  });

  it("fits the registry's description limit", () => {
    expect(server.description.length).toBeLessThanOrEqual(100);
  });
});
