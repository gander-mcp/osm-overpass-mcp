# OSM Overpass MCP

An [MCP](https://modelcontextprotocol.io) server that runs OpenStreetMap
[Overpass API](https://wiki.openstreetmap.org/wiki/Overpass_API) queries and
returns the raw response or GeoJSON. In clients that support MCP Apps, a result
with geometry is shown on a
[map](https://gander-mcp.github.io/osm-overpass-mcp/usage.html#map-view), which
loads tiles from `tile.openstreetmap.org`.

Add it to Claude Code (requires Node.js >= 26, or Bun: use `bunx --bun` instead of
`npx -y`):

```sh
claude mcp add overpass -- npx -y @gander-mcp/osm-overpass-mcp
```

To run it over HTTP in Docker, see
[Behind a reverse proxy](https://gander-mcp.github.io/osm-overpass-mcp/usage.html#behind-a-reverse-proxy).
The HTTP transport has no authentication.

**[Documentation](https://gander-mcp.github.io/osm-overpass-mcp/)** ·
[Development](https://github.com/gander-mcp/osm-overpass-mcp/blob/main/DEVELOPMENT.md) ·
[AGPL-3.0-only](https://github.com/gander-mcp/osm-overpass-mcp/blob/main/LICENSE)

## Public server

No installation needed. Connector URL:
`https://osm-overpass-mcp.gander.tools/mcp` (tool: `overpass_query`).

```sh
claude mcp add --transport http overpass https://osm-overpass-mcp.gander.tools/mcp
```

It has no authentication and no availability guarantee. Your queries pass through
this server, so do not put private data in them.
