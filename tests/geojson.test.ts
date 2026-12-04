import { describe, it } from "node:test";
import { expect } from "expect";
import { GeoJsonConversionError, toGeoJson } from "../src/geojson.ts";
import fixture from "./fixtures/overpass-response.json" with { type: "json" };

describe("toGeoJson", () => {
  it("converts an Overpass JSON response to a FeatureCollection", () => {
    const gj = toGeoJson(JSON.stringify(fixture));
    expect(gj.type).toBe("FeatureCollection");
    expect(Array.isArray(gj.features)).toBe(true);
    expect(gj.features.length).toBeGreaterThan(0);
  });

  it("throws GeoJsonConversionError on non-JSON input", () => {
    expect(() => toGeoJson("<osm><node/></osm>")).toThrow(
      GeoJsonConversionError,
    );
  });

  it("throws GeoJsonConversionError when the JSON is not an Overpass document", () => {
    expect(() => toGeoJson(JSON.stringify({ hello: "world" }))).toThrow(
      /elements/,
    );
  });
});
