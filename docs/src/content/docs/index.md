---
title: OSM Overpass MCP
# The page title equals the site title; without this the tab shows it twice.
head:
  - tag: title
    content: OSM Overpass MCP
---

Query OpenStreetMap through the Overpass API from your LLM client.

## Install

Requires Node.js >= 26, or Bun (use `bunx --bun` instead of `npx -y`).

Add the server to Claude Code:

```sh
claude mcp add overpass -- npx -y @gander-mcp/osm-overpass-mcp
```

Check it with `claude mcp list`: `overpass` should show as connected.

For Claude Desktop, open **Settings → Developer → Edit Config** from the system
menu bar, add the block below, then quit Claude Desktop completely and reopen it.
Other MCP clients that read an `mcpServers` block take the same entry.

```json
{
  "mcpServers": {
    "overpass": {
      "command": "npx",
      "args": ["-y", "@gander-mcp/osm-overpass-mcp"]
    }
  }
}
```

If the file already has `mcpServers`, add only the `overpass` entry inside it.
[HTTP transport and other options](/osm-overpass-mcp/usage.html).

### Public server

No installation needed. Connector URL:
`https://osm-overpass-mcp.gander.tools/mcp` (tool: `overpass_query`).

```sh
claude mcp add --transport http overpass https://osm-overpass-mcp.gander.tools/mcp
```

It has no authentication and no availability guarantee. Your queries pass through
this server, so do not put private data in them.

## Ask, and the query runs

You ask:

> List the pharmacies in central Warsaw with their names and addresses.

The model calls `overpass_query` with Overpass QL such as:

```
[out:json][timeout:25];
nwr[amenity=pharmacy]
(52.225,21.000,
   52.240,21.025);
out center;
```

On 2026-12-18 the public Overpass API returned 21 pharmacies for this query. With
`geojson: true`, one of them looks like this (some tags left out):

```json
{
  "type": "Feature",
  "id": "node/308190809",
  "properties": {
    "name": "Cefarm",
    "addr:street": "Nowy Świat",
    "addr:housenumber": "60",
    "opening_hours": "Mo-Fr 08:00-20:00; Sa 10:00-16:00; Su off"
  },
  "geometry": { "type": "Point", "coordinates": [21.0185372, 52.2358121] }
}
```

Data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL.

To try it in Claude Code, type: “Find pharmacies open 24/7 in central Warsaw and
list their names and addresses.”

## Why this server

- **Faithful:** one tool that returns the raw Overpass response, or GeoJSON when
  you ask for it.
- **Your instance:** point `OVERPASS_ENDPOINT` at any Overpass API, including a
  local one.
- **Verifiable:** releases are staged on npm with provenance, attestations and
  an SBOM.
- **One command:** `npx` or `bunx --bun`, over stdio or HTTP.

## Before you rely on it

- The HTTP transport has **no authentication**. Keep it on localhost, or put it
  behind your own TLS reverse proxy and access control.
- The default endpoint is a shared public service that may queue or reject
  requests.
- Results over 200,000 characters are refused.

## More

- [Usage and configuration](/osm-overpass-mcp/usage.html)
- [For contributors: testing with a local Overpass](/osm-overpass-mcp/testing.html) (needs a clone
  of the repository)
- [Source on GitHub](https://github.com/gander-mcp/osm-overpass-mcp)
