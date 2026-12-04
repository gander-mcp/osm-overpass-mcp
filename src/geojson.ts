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

/**
 * Convert a raw Overpass JSON response body into a GeoJSON `FeatureCollection`.
 * Throws {@link GeoJsonConversionError} if the body is not Overpass JSON.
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

  const collection = osm2geojson(parsed as Record<string, unknown>, {
    completeFeature: true,
    renderTagged: true,
    excludeWay: false,
  }) as FeatureCollection;
  if (
    collection.type !== "FeatureCollection" ||
    !Array.isArray(collection.features)
  ) {
    throw new GeoJsonConversionError(
      "osm2geojson-lite did not return a FeatureCollection",
    );
  }
  return collection;
}
