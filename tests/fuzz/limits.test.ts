import { isIP } from "node:net";
import { describe, it } from "node:test";
import { expect } from "expect";
import * as fc from "fast-check";
import { resolveClient } from "../../src/limits.ts";

const address = fc.oneof(fc.ipV4(), fc.ipV6());
const entry = fc.oneof(
  address,
  address.map((a) => `[${a}]:80`),
  fc.string(),
);
const header = fc.array(entry).map((entries) => entries.join(","));
const hops = fc.integer({ min: 0, max: 10 });

describe("resolveClient properties", () => {
  it("gives an address, a /64 or the connection's", async () => {
    await fc.assert(
      fc.property(
        fc.option(address, { nil: undefined }),
        fc.option(header, { nil: undefined }),
        hops,
        (connection, forwardedFor, trustProxy) => {
          const client = resolveClient(connection, forwardedFor, trustProxy);
          if (client === resolveClient(connection, undefined, 0)) return;
          expect(isIP(client?.replace(/\/64$/, "") ?? "")).not.toBe(0);
        },
      ),
    );
  });

  it("ignores entries the client put before the trusted ones", async () => {
    await fc.assert(
      fc.property(
        address,
        fc.string(),
        fc.array(address, { minLength: 1, maxLength: 10 }),
        (connection, forged, trusted) => {
          const real = trusted.join(",");
          expect(
            resolveClient(connection, `${forged},${real}`, trusted.length),
          ).toBe(resolveClient(connection, real, trusted.length));
        },
      ),
    );
  });
});
