---
title: Testing
---

`npm run test:local` and the MCP Inspector run against a local Overpass from
`compose.yaml`. Commands for the mocked tests are in
[DEVELOPMENT.md](https://github.com/gander-mcp/osm-overpass-mcp/blob/main/DEVELOPMENT.md).

## Local Overpass

`compose.yaml` runs Overpass with the Mazovia (Poland) extract and this server
over Streamable HTTP. For other data see [other regions](#other-regions).

```sh
# the mcp container uses this node_modules
npm ci
docker compose up -d
docker compose logs -f overpass-api
```

The first start downloads about 290 MB and builds a database of about 6 GB. The
import is done when this returns a non-zero count:

```sh
curl -d 'data=[out:json];nwr[amenity=pharmacy](52.225,21.000,52.240,21.025);out count;' \
  http://localhost:12345/api/interpreter
```

- A repeated query may get a `duplicate_query` error page: add or change
  `[timeout:200]` after `[out:json]`.
- The MCP server is at `http://127.0.0.1:3030/mcp` (`overpass` in `.mcp.json`).
  After a code change run `docker compose restart mcp`.
- `test:local` and `test:inspector` need only `docker compose up -d overpass-api`.
- The `mcp` service accepts only `localhost` and `127.0.0.1` as `Host` and
  `Origin` (`OVERPASS_MCP_ALLOWED_HOSTS`).
- `docker compose stop` keeps the database, `docker compose down -v` deletes it.

### Smallest database

Monaco is the quickest to load: a download under 1 MB, a database of about
80 MB, ready in seconds. Put this in `compose.override.yaml`:

```yaml
services:
  overpass-api:
    environment:
      OVERPASS_PLANET_URL: https://download.geofabrik.de/europe/monaco-latest.osm.pbf
      OVERPASS_DIFF_URL: https://download.geofabrik.de/europe/monaco-updates/
    volumes:
      - overpass-db-monaco:/db

volumes:
  overpass-db-monaco:
```

The example prompts and `test:local` query Warsaw, so with Monaco they return
nothing or fail. Remove the file to go back to Mazovia.

### Other regions

Pick an extract on [Geofabrik](https://download.geofabrik.de/) and put its
`.osm.pbf` URL and updates URL into `compose.override.yaml` next to
`compose.yaml` (git ignores it; `docker compose up -d` merges it). Give each
region its own volume, otherwise the existing database is kept. Poland:

```yaml
services:
  overpass-api:
    environment:
      OVERPASS_PLANET_URL: https://download.geofabrik.de/europe/poland-latest.osm.pbf
      OVERPASS_DIFF_URL: https://download.geofabrik.de/europe/poland-updates/
    volumes:
      - overpass-db-poland:/db

volumes:
  overpass-db-poland:
```

The whole world comes ready-made from the Overpass dev server, with nothing to
import (about 380 GiB of SSD, or 285 GiB with `OVERPASS_META: "no"`):

```yaml
services:
  overpass-api:
    environment:
      OVERPASS_MODE: clone
      OVERPASS_DIFF_URL: https://planet.openstreetmap.org/replication/minute/
      OVERPASS_UPDATE_SLEEP: "60"
    volumes:
      - overpass-db-planet:/db

volumes:
  overpass-db-planet:
```

## MCP Inspector

### Run

```sh
npm ci
docker compose up -d overpass-api
# only for the `dist` server
npm run build
# opens the Inspector in the browser
npm run test:inspector
```

Connect `dev` (runs from source) or `dist` (runs the build). The message that
the server list cannot be edited is expected with `--config`.

- **Tools** → `overpass_query`: paste a query, set `geojson`, run it. For Monaco:

  ```
  [out:json][timeout:25];
  nwr[amenity=pharmacy]
  (43.72,7.40,43.76,7.45);
  out center;
  ```

  With `geojson` set to `true` the query needs geometry:

  ```
  [out:json][timeout:25];
  way[building]
  (43.730,7.415,43.745,7.430);
  out geom 5;
  ```

- **Prompts**: get a prompt and copy its second message, the query, into the tool.
- After changing the code, reconnect the server so the Inspector reads the new
  tool schema.
- A repeated query may get a `duplicate_query` error: change `[timeout:25]`.
