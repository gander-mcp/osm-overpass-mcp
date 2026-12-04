import { describe, it } from "node:test";
import { expect } from "expect";
import { toGeoJson } from "../src/geojson.ts";
import simpleFixture from "./fixtures/overpass-response.json" with {
  type: "json",
};
import richFixture from "./fixtures/overpass-response-rich.json" with {
  type: "json",
};

/**
 * Characterization baseline for `toGeoJson`. Originally captured from
 * `osmtogeojson@3.0.0-beta.5`; the exact same feature set is produced by
 * `osm2geojson-lite` with the options in `src/geojson.ts`, so this test is kept
 * as a permanent regression guard on the conversion contract and that option
 * choice (see openspec change replace-osmtogeojson-with-osm2geojson-lite).
 *
 * A "shape" is the sorted list of `<geometry.type> <stable-id>` strings, where
 * the stable id is the feature `id` (falling back to `properties.id`). This is
 * intentionally independent of the exact `properties` key layout.
 */
function shape(rawBody: string): string[] {
  const gj = toGeoJson(rawBody);
  return gj.features
    .map((feature) => {
      const f = feature as {
        id?: unknown;
        geometry?: { type?: string } | null;
        properties?: { id?: unknown } | null;
      };
      const id = f.id ?? f.properties?.id ?? "?";
      return `${f.geometry?.type ?? "null"} ${String(id)}`;
    })
    .sort();
}

describe("toGeoJson characterization baseline", () => {
  it("simple fixture: two standalone nodes", () => {
    const gj = toGeoJson(JSON.stringify(simpleFixture));
    expect(gj.type).toBe("FeatureCollection");
    expect(gj.features).toHaveLength(2);
    expect(shape(JSON.stringify(simpleFixture))).toEqual([
      "Point node/1",
      "Point node/2",
    ]);
  });

  it("rich fixture: nodes, ways, and a multipolygon relation", () => {
    const gj = toGeoJson(JSON.stringify(richFixture));
    expect(gj.type).toBe("FeatureCollection");
    expect(gj.features).toHaveLength(5);
    expect(shape(JSON.stringify(richFixture))).toEqual([
      "LineString way/210",
      "Point node/100",
      "Point node/101",
      "Polygon relation/300",
      "Polygon way/200",
    ]);
  });
});
