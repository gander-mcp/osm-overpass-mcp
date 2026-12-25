import { describe, it } from "node:test";
import { expect } from "expect";
import {
  convertGeoJson,
  GeoJsonConversionError,
  toGeoJson,
} from "../src/geojson.ts";

describe("toGeoJson", () => {
  it("fails the conversion for a field of the wrong type", () => {
    for (const element of [
      { type: "node", id: 1, members: {} },
      { type: "way", id: 1, geometry: {} },
      { type: "way", id: 1, nodes: " " },
      { type: "node", id: { toString: 0 } },
    ]) {
      const body = JSON.stringify({ elements: [element] });
      expect(() => toGeoJson(body)).toThrow(GeoJsonConversionError);
      expect(() => toGeoJson(body)).toThrow("set geojson to false");
    }
  });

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

describe("toGeoJson relation expansion", () => {
  const way = {
    type: "way",
    ref: 1,
    geometry: [
      { lat: 1, lon: 1 },
      { lat: 2, lon: 2 },
    ],
  };
  const sub = (ref: number | string) => ({ type: "relation", ref });
  const relation = (id: number, ...members: object[]) => ({
    type: "relation",
    id,
    tags: { type: "route" },
    members,
  });
  const convert =
    (...elements: object[]) =>
    () =>
      toGeoJson(JSON.stringify({ elements }));

  it("refuses shared sub-relations that expand past the budget", () => {
    const layers = 40;
    const elements = Array.from({ length: layers * 2 }, (_, i) => {
      const next = (Math.floor(i / 2) + 1) * 2;
      const subs = next < layers * 2 ? [sub(next), sub(next + 1)] : [];
      return relation(i, way, ...subs);
    });
    expect(convert(...elements)).toThrow(GeoJsonConversionError);
    expect(convert(...elements)).toThrow(/expand/);
  });

  it("converts a superrelation within the budget", () => {
    expect(convert(relation(1, way, sub(2)), relation(2, way))).not.toThrow();
  });

  it("counts the points of a way given by ref only", () => {
    const nodes = Array.from({ length: 1000 }, (_, i) => i + 1);
    const elements = [
      ...nodes.map((id) => ({ type: "node", id, lat: 1, lon: id / 1000 })),
      { type: "way", id: 1, nodes },
      ...Array.from({ length: 201 }, (_, i) =>
        relation(i, { type: "way", ref: 1 }),
      ),
    ];
    expect(convert(...elements)).toThrow(/expand/);
  });

  it("counts way points whichever field the converter would read", () => {
    const nodes = Array.from({ length: 1000 }, (_, i) => i + 1);
    const points = nodes.map((id) => ({ type: "node", id, lat: 1, lon: 1 }));
    const many = (member: object) =>
      Array.from({ length: 201 }, (_, i) => relation(i, member));
    const ref = { type: "way", ref: 1 };
    for (const geometry of [false, ""]) {
      const way = { type: "way", id: 1, geometry, nodes };
      expect(convert(...points, way, ...many(ref))).toThrow(/not an array/);
      expect(
        convert(...points, way, ...many({ ...ref, geometry, nodes })),
      ).toThrow(/not an array/);
    }
    // Duplicate copies are merged: `null` in one makes the converter use `nodes`.
    const short = { type: "way", id: 1, geometry: [{ lat: 1, lon: 1 }], nodes };
    const copy = { type: "way", id: 1, geometry: null };
    expect(convert(...points, short, copy, ...many(ref))).toThrow(/expand/);
  });

  it("refuses relations that include each other", () => {
    expect(convert(relation(1, way, sub(1)))).toThrow(/cycle/);
    expect(convert(relation(1, way, sub(2)), relation(2, way, sub(1)))).toThrow(
      /cycle/,
    );
  });

  it("refuses refs that are not numbers", () => {
    expect(convert(relation(1, way, sub("02")), relation(2, way))).toThrow(
      /not a number/,
    );
  });
});

describe("element types", () => {
  it("refuses a type that is not a string", () => {
    for (const elements of [
      [{ type: ["way"], id: 1, center: { lat: 1, lon: 1 } }],
      [{ type: "relation", id: 1, members: [{ type: ["way"], ref: 1 }] }],
      [null],
    ]) {
      expect(() => toGeoJson(JSON.stringify({ elements }))).toThrow(
        /type that is not a string/,
      );
    }
  });
});

describe("convertGeoJson", () => {
  const body = JSON.stringify({
    elements: [{ type: "node", id: 1, lat: 52, lon: 21 }],
  });

  it("converts as toGeoJson does", async () => {
    expect(await convertGeoJson(body)).toBe(JSON.stringify(toGeoJson(body)));
  });

  it("rejects a failed conversion", async () => {
    await expect(convertGeoJson("<osm/>")).rejects.toThrow(
      GeoJsonConversionError,
    );
  });

  it("stops a conversion the caller cancels", async () => {
    const ctl = new AbortController();
    const running = convertGeoJson(body, 5000, ctl.signal);
    ctl.abort();
    await expect(running).rejects.toThrow(/cancelled/);
    await expect(convertGeoJson(body, 5000, ctl.signal)).rejects.toThrow(
      /cancelled/,
    );
  });

  it("stops a conversion at the time limit", async () => {
    await expect(convertGeoJson(body, 1)).rejects.toThrow(/longer than 1 ms/);
  });
});
