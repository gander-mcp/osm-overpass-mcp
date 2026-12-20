import { describe, it } from "node:test";
import { expect } from "expect";
import { GeoJsonConversionError, toGeoJson } from "../src/geojson.ts";

describe("toGeoJson", () => {
  const convert = (...elements: object[]) =>
    toGeoJson(JSON.stringify({ elements }));
  const node = { type: "node", id: 1, lat: 1, lon: 1 };
  const way = { type: "way", id: 2, nodes: [1] };

  it("rejects elements the converter would silently drop", () => {
    for (const element of [
      way,
      { type: "relation", id: 3, members: [{ type: "way", ref: 2 }] },
      { type: "node", id: 4, tags: { a: "b" } },
      { type: "relation", id: 5, bounds: {} },
    ]) {
      expect(() => convert({ ...node, id: 9 }, element)).toThrow(/out geom/);
    }
  });

  it("rejects ways with only bounds or with missing nodes", () => {
    for (const element of [
      { ...way, nodes: [9], bounds: {} },
      { ...way, nodes: [1, 9] },
      { ...way, nodes: [] },
    ]) {
      expect(() => convert(node, element)).toThrow(/way 2 has no geometry/);
    }
  });

  it("rejects relations with missing members, ignoring relation members", () => {
    const relation = (...members: object[]) => ({
      type: "relation",
      id: 3,
      bounds: {},
      members,
    });
    const inline = { type: "node", ref: 7, lat: 1, lon: 1 };
    const missing = { type: "way", ref: 8 };
    const sub = { type: "relation", ref: 9 };

    expect(() => convert(relation(inline, missing))).toThrow(
      /relation 3 has no geometry/,
    );
    expect(() => convert(relation(sub))).toThrow(/relation 3/);
    const line = {
      type: "way",
      ref: 6,
      geometry: [
        { lat: 1, lon: 1 },
        { lat: 2, lon: 2 },
      ],
    };
    expect(() => convert(relation(line, sub))).not.toThrow();
  });

  it("rejects geometry clipped by a bounding box", () => {
    const point = { lat: 1, lon: 1 };
    for (const geometry of [
      [null, null],
      [null, point, point],
    ]) {
      expect(() => convert({ ...way, geometry })).toThrow(/way 2/);
      expect(() =>
        convert({
          type: "relation",
          id: 3,
          members: [{ type: "way", ref: 2, geometry }],
        }),
      ).toThrow(/relation 3/);
    }
  });

  it("rejects relations the converter reduces to their members", () => {
    const members = [{ type: "node", ref: 7, lat: 1, lon: 1 }];
    expect(() =>
      convert({ type: "relation", id: 3, tags: { type: "site" }, members }),
    ).toThrow(/relation 3 cannot be represented/);
  });

  it("accepts geometry given inline or through recursed members", () => {
    const relation = {
      type: "relation",
      id: 3,
      members: [{ type: "way", ref: 2 }],
    };
    expect(() => convert(relation, way, { ...node, lat: 2 })).not.toThrow();
    expect(() => convert({ ...way, center: { lat: 1, lon: 1 } })).not.toThrow();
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

  it("does not advise adding geometry for a count result", () => {
    const body = JSON.stringify({ elements: [{ type: "count", id: 0 }] });
    expect(() => toGeoJson(body)).toThrow(
      "`count` elements cannot be represented in GeoJSON; set geojson to false",
    );
  });
});
