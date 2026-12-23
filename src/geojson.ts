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
  /** `out geom(bbox)` puts `null` for every point outside the box. */
  geometry?: unknown[];
  center?: unknown;
  bounds?: unknown;
  members?: Array<{
    type: string;
    ref: number;
    lat?: number;
    geometry?: unknown[];
  }>;
}

/** A result within the 200,000-character limit holds far fewer points than this. */
const MAX_RELATION_POINTS = 200_000;

const isWhole = (geometry: unknown[]) => geometry.every(Boolean);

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
      (e.center ||
        // Every point: the converter would silently cut the way short.
        (e.geometry
          ? isWhole(e.geometry)
          : e.nodes?.length &&
            e.nodes.every((id) => located.has(`node/${id}`))))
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
            (m.geometry
              ? isWhole(m.geometry)
              : located.has(`${m.type}/${m.ref}`)),
        ))
    ) {
      located.add(key(e));
    }
  }
  return elements.find((e) => !located.has(key(e)));
}

/**
 * The longer of `geometry` and `nodes`: the converter picks one by truthiness, after
 * merging duplicates, so neither alone bounds what it copies.
 */
function wayLength(way: { geometry?: unknown; nodes?: unknown }): number {
  const lengths = [way.geometry, way.nodes].map((value) => {
    if (value == null) return 0;
    if (Array.isArray(value)) return value.length;
    throw new GeoJsonConversionError("way geometry or nodes is not an array");
  });
  return Math.max(...lengths);
}

/**
 * The converter copies a sub-relation's ways into every parent, so a small body can
 * grow exponentially. It is synchronous: the input has to be refused up front.
 */
function assertBoundedRelations(elements: Element[]): void {
  const wayPoints = new Map<number, number>();
  // Every copy of an id: the converter merges duplicates.
  const relations = new Map<number, Element[]>();
  for (const e of elements) {
    if (e.type !== "way" && e.type !== "relation") continue;
    // The converter also resolves "05" to 5, which would hide a member from this count.
    if (
      typeof e.id !== "number" ||
      e.members?.some((m) => m.type !== "node" && typeof m.ref !== "number")
    ) {
      throw new GeoJsonConversionError(
        `${e.type} has an id or member ref that is not a number`,
      );
    }
    if (e.type === "way") {
      wayPoints.set(e.id, Math.max(wayLength(e), wayPoints.get(e.id) ?? 0));
    } else {
      const copies = relations.get(e.id);
      if (copies) copies.push(e);
      else relations.set(e.id, [e]);
    }
  }

  // Bottom-up (sub-relations first), so no recursion and a cycle is never ready.
  const waiting = new Map<number, number>();
  const parents = new Map<number, number[]>();
  for (const [id, copies] of relations) {
    let subs = 0;
    for (const m of copies.flatMap((c) => c.members ?? [])) {
      if (m.type !== "relation" || !relations.has(m.ref)) continue;
      subs++;
      const list = parents.get(m.ref);
      if (list) list.push(id);
      else parents.set(m.ref, [id]);
    }
    waiting.set(id, subs);
  }
  const ready = [...relations.keys()].filter((id) => !waiting.get(id));
  const totals = new Map<number, number>();
  let sum = 0;
  // `ready` grows while it is iterated.
  for (const id of ready) {
    let total = 0;
    for (const copy of relations.get(id) ?? []) {
      let points = 0;
      for (const m of copy.members ?? []) {
        if (m.type === "node") points += 1;
        else if (m.type === "relation") points += totals.get(m.ref) ?? 0;
        else {
          points += Math.max(1, wayLength(m), wayPoints.get(m.ref) ?? 0);
        }
      }
      total = Math.max(total, points);
    }
    totals.set(id, total);
    sum += total;
    if (sum > MAX_RELATION_POINTS) {
      throw new GeoJsonConversionError(
        `relations expand to more than ${MAX_RELATION_POINTS} points; query fewer relations or set geojson to false`,
      );
    }
    for (const parent of parents.get(id) ?? []) {
      const left = (waiting.get(parent) ?? 0) - 1;
      waiting.set(parent, left);
      if (!left) ready.push(parent);
    }
  }
  if (ready.length < relations.size) {
    throw new GeoJsonConversionError(
      "relations include each other in a cycle; set geojson to false",
    );
  }
}

/**
 * Convert a raw Overpass JSON response body into a GeoJSON `FeatureCollection`.
 * Throws {@link GeoJsonConversionError} if the body is not Overpass JSON, its
 * `remark` reports a runtime error, an element has no geometry, or its relations
 * form a cycle or expand past the point budget.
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

  const { elements } = parsed as { elements: Element[] };
  const unlocated = findUnlocated(elements);
  if (unlocated) {
    // `out count`, `area` and derived elements: no `out` mode gives them geometry.
    if (!["node", "way", "relation"].includes(unlocated.type ?? "")) {
      throw new GeoJsonConversionError(
        `\`${unlocated.type}\` elements cannot be represented in GeoJSON; set geojson to false`,
      );
    }
    throw new GeoJsonConversionError(
      `${unlocated.type} ${unlocated.id} has no geometry; end the query with \`out geom;\` (no bounding box), \`out center;\` or \`out;>;out skel;\``,
    );
  }

  assertBoundedRelations(elements);

  const collection = osm2geojson(parsed as Record<string, unknown>, {
    completeFeature: true,
    renderTagged: true,
    excludeWay: false,
  }) as FeatureCollection;

  // Some relation types (site, restriction) yield only their members.
  const ids = new Set(
    (collection.features as Array<{ id?: string }>).map((f) => f.id),
  );
  const dropped = elements.find(
    (e) => e.type === "relation" && !ids.has(`relation/${e.id}`),
  );
  if (dropped) {
    throw new GeoJsonConversionError(
      `relation ${dropped.id} cannot be represented in GeoJSON; set geojson to false`,
    );
  }
  return collection;
}
