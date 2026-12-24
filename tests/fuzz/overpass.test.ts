import { describe, it } from "node:test";
import { expect } from "expect";
import * as fc from "fast-check";
import { parseRetryAfter } from "../../src/overpass.ts";

describe("parseRetryAfter properties", () => {
  it("is never negative or NaN", async () => {
    const value = fc.oneof(
      fc.string(),
      fc.double().map(String),
      fc.date({ noInvalidDate: true }).map((d) => d.toUTCString()),
      fc.constant(null),
    );
    await fc.assert(
      fc.property(value, fc.nat(), (header, now) => {
        // False for NaN too.
        expect(parseRetryAfter(header, now)).toBeGreaterThanOrEqual(0);
      }),
    );
  });
});
