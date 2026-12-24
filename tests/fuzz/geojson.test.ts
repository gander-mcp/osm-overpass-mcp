import { describe, it } from "node:test";
import { expect } from "expect";
import * as fc from "fast-check";
import { GeoJsonConversionError, toGeoJson } from "../../src/geojson.ts";

const convert = (body: string) => {
  try {
    expect(toGeoJson(body).type).toBe("FeatureCollection");
  } catch (err) {
    if (!(err instanceof GeoJsonConversionError)) throw err;
  }
};

// Few ids and types, so that references often hit and the deep paths run.
const id = fc.integer({ min: 1, max: 5 });
const type = fc.constantFrom("node", "way", "relation", "area");
const coordinate = fc.double({ min: -90, max: 90, noNaN: true });
const point = fc.record({ lat: coordinate, lon: coordinate });
/** Mostly the right shape, sometimes any JSON value. */
const loose = <T>(value: fc.Arbitrary<T>) =>
  fc.oneof(
    { weight: 9, arbitrary: value },
    { weight: 1, arbitrary: fc.jsonValue() },
  );
const geometry = loose(fc.array(fc.option(point), { maxLength: 4 }));
const member = fc.record(
  { type, ref: loose(id), lat: coordinate, lon: coordinate, geometry },
  { requiredKeys: ["type", "ref"] },
);
const element = fc.record(
  {
    type,
    id: loose(id),
    lat: coordinate,
    lon: coordinate,
    nodes: loose(fc.array(id, { maxLength: 4 })),
    geometry,
    center: loose(point),
    members: loose(fc.array(loose(member), { maxLength: 4 })),
    tags: loose(fc.dictionary(fc.string(), fc.string())),
  },
  { requiredKeys: ["type", "id"] },
);

// No `loose` values: every field has the type Overpass sends.
const points = fc.array(fc.option(point), { maxLength: 4 });
const typedElement = fc.record(
  {
    type,
    id,
    lat: coordinate,
    lon: coordinate,
    nodes: fc.array(id, { maxLength: 4 }),
    geometry: points,
    center: point,
    members: fc.array(
      fc.record(
        {
          type,
          ref: id,
          lat: coordinate,
          lon: coordinate,
          geometry: points,
        },
        { requiredKeys: ["type", "ref"] },
      ),
      { maxLength: 4 },
    ),
    tags: fc.dictionary(fc.string(), fc.string()),
  },
  { requiredKeys: ["type", "id"] },
);

describe("toGeoJson properties", () => {
  it("converts or rejects any text", async () => {
    await fc.assert(fc.property(fc.string(), convert));
  });

  it("converts or rejects any Overpass-like document", async () => {
    const document = fc.record({
      elements: fc.array(loose(element), { maxLength: 6 }),
    });
    await fc.assert(
      fc.property(document, (d) => convert(JSON.stringify(d))),
      { numRuns: 1000 },
    );
  });

  // `toGeoJson` wraps any unexpected exception, which the tests above accept.
  it("meets no unexpected exception for well-typed elements", async () => {
    await fc.assert(
      fc.property(fc.array(typedElement, { maxLength: 6 }), (elements) => {
        try {
          toGeoJson(JSON.stringify({ elements }));
        } catch (err) {
          expect((err as Error).message).not.toMatch(
            /^response cannot be converted/,
          );
        }
      }),
      { numRuns: 1000 },
    );
  });
});
