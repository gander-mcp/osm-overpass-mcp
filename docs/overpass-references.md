# Overpass API — Reference Links

When working with Overpass API queries (Overpass QL) in this project, use these references:

- Language reference (syntax): https://wiki.openstreetmap.org/wiki/Overpass_API/Overpass_QL
- Language guide (more approachable): https://wiki.openstreetmap.org/wiki/Overpass_API/Language_Guide
- Full user manual: https://dev.overpass-api.de/overpass-doc/en/
- Query examples by use case: https://wiki.openstreetmap.org/wiki/Overpass_API/Overpass_API_by_Example
- Areas (querying by administrative boundary): https://wiki.openstreetmap.org/wiki/Overpass_API/Areas
- Technical terms / wording glossary: https://wiki.openstreetmap.org/wiki/Overpass_API/Wording
- FAQ: https://wiki.openstreetmap.org/wiki/Overpass_API/FAQ
- Main API page (overview, public instances, limitations): https://wiki.openstreetmap.org/wiki/Overpass_API

## Public endpoint

- `https://overpass-api.de/api/interpreter` (POST, body: `data=<url-encoded query>`)
- Rate limits apply — cache responses, add a unique `User-Agent`/`Referer` header, back off 30s on HTTP 429/406.

## Node.js / TypeScript clients

- `overpass-ts` — https://www.npmjs.com/package/overpass-ts (TS, JSON/XML, streaming)
- `query-overpass` — https://www.npmjs.com/package/query-overpass (simple wrapper/CLI)

## Interactive testing / debugging

- Overpass Turbo (build/test queries visually): https://overpass-turbo.eu/
- Query form (plain text submission): http://overpass-api.de/query_form.html

## Output conversion

- `osm2geojson-lite` — https://www.npmjs.com/package/osm2geojson-lite (OSM/Overpass JSON → GeoJSON, zero-dependency; used by `src/geojson.ts` with `completeFeature: true, renderTagged: true, excludeWay: false`)
