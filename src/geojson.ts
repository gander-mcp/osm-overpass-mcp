import osm2geojson from "osm2geojson-lite";

/** Minimal GeoJSON shape we rely on; osm2geojson-lite produces a full FeatureCollection. */
export interface FeatureCollection {
  type: "FeatureCollection";
  features: unknown[];
}

export class GeoJsonConversionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GeoJsonConversionError";
  }
}

interface Element {
  type?: string;
  id?: number;
  lat?: number;
  nodes?: number[];
  geometry?: unknown;
  center?: unknown;
  bounds?: unknown;
  members?: Array<{
    type: string;
    ref: number;
    lat?: number;
    geometry?: unknown;
  }>;
}

/** The converter silently drops elements it cannot place; find the first such one. */
function findUnlocated(elements: Element[]): Element | undefined {
  const located = new Set<string>();
  const key = (e: Element) => `${e.type}/${e.id}`;
  for (const e of elements) {
    if (e.type === "node" && e.lat !== undefined) located.add(key(e));
  }
  for (const e of elements) {
    if (
      e.type === "way" &&
      (e.geometry ||
        e.center ||
        // Every node: the converter would silently cut the way short.
        (e.nodes?.length && e.nodes.every((id) => located.has(`node/${id}`))))
    ) {
      located.add(key(e));
    }
  }
  // Every node and way member, or the shape comes out cut. Relation members (e.g.
  // boundary subareas) never carry geometry, so they are not required.
  // shortcut: a relation made only of relations counts as unplaced, resolve members recursively if superrelations matter.
  for (const e of elements) {
    if (e.type !== "relation") continue;
    const parts = e.members?.filter((m) => m.type !== "relation") ?? [];
    if (
      e.center ||
      (parts.length &&
        parts.every(
          (m) =>
            m.lat !== undefined ||
            m.geometry ||
            located.has(`${m.type}/${m.ref}`),
        ))
    ) {
      located.add(key(e));
    }
  }
  return elements.find((e) => !located.has(key(e)));
}

/**
 * Convert a raw Overpass JSON response body into a GeoJSON `FeatureCollection`.
 * Throws {@link GeoJsonConversionError} if the body is not Overpass JSON, its
 * `remark` reports a runtime error, or an element has no geometry.
 */
export function toGeoJson(rawBody: string): FeatureCollection {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch (err) {
    throw new GeoJsonConversionError(
      `response is not valid JSON: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (
    typeof parsed !== "object" ||
    parsed === null ||
    !Array.isArray((parsed as { elements?: unknown }).elements)
  ) {
    throw new GeoJsonConversionError(
      "response is not an Overpass JSON document (no `elements` array)",
    );
  }

  // An aborted query still answers 200 with partial `elements`; only `remark` tells.
  const { remark } = parsed as { remark?: unknown };
  if (typeof remark === "string" && remark.includes("runtime error")) {
    throw new GeoJsonConversionError(remark);
  }

  const unlocated = findUnlocated((parsed as { elements: Element[] }).elements);
  if (unlocated) {
    throw new GeoJsonConversionError(
      `${unlocated.type} ${unlocated.id} has no geometry; end the query with \`out geom;\`, \`out center;\` or \`out;>;out skel;\``,
    );
  }

  return osm2geojson(parsed as Record<string, unknown>, {
    completeFeature: true,
    renderTagged: true,
    excludeWay: false,
  }) as FeatureCollection;
}
