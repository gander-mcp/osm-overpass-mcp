---
title: Usage
---

An [MCP](https://modelcontextprotocol.io) server that lets an LLM client run
OpenStreetMap [Overpass API](https://wiki.openstreetmap.org/wiki/Overpass_API)
queries. [Source on GitHub](https://github.com/gander-mcp/osm-overpass-mcp).

## Install

Requires **Node.js >= 26** or **Bun** (use `bunx --bun` instead of `npx -y` in
the commands below). Nothing to install up front, `npx` downloads the package
(also published as `osm-overpass-mcp`):

`stdio`:

```sh
npx -y @gander-mcp/osm-overpass-mcp
```

HTTP, at `http://127.0.0.1:3000/mcp`:

```sh
npx -y @gander-mcp/osm-overpass-mcp --transport http
```

## Connect to Claude

### stdio

Claude Code starts the server itself:

```sh
claude mcp add overpass -- npx -y @gander-mcp/osm-overpass-mcp
```

Or from JSON:

```sh
claude mcp add-json overpass '{"command":"npx","args":["-y","@gander-mcp/osm-overpass-mcp"]}'
```

Claude Desktop, in `claude_desktop_config.json`:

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

### HTTP

Start the server and keep it running, then add it to Claude Code:

```sh
npx -y @gander-mcp/osm-overpass-mcp --transport http
```

```sh
claude mcp add --transport http overpass http://127.0.0.1:3000/mcp
```

Or from JSON:

```sh
claude mcp add-json overpass '{"type":"http","url":"http://127.0.0.1:3000/mcp"}'
```

**The HTTP transport has no authentication.** To expose it beyond localhost, set
`OVERPASS_MCP_HOST` and put it behind your own TLS reverse proxy and access
control.

## The `overpass_query` tool

| Argument | Default | Description |
| --- | --- | --- |
| `query` | required | Overpass QL query, e.g. `node[amenity=pharmacy](50.0,19.9,50.1,20.0);out;` |
| `geojson` | `false` | `false` returns the Overpass response as is; `true` returns a GeoJSON `FeatureCollection` |

`geojson: true` needs `[out:json]` and geometry in the output (`out geom;`,
`out center;` or `out;>;out skel;`), e.g. `[out:json];node(1);out geom;`.

If a query runs out of time or memory on the Overpass side, `geojson: true` returns
an error. `geojson: false` does not: check the `remark` field. `[out:csv]` has no `remark`, so
an aborted query only looks short or empty.

## Example prompts

`find-pharmacies`, `map-buildings` and `count-restaurants` ask the model to run a
ready query for central Warsaw with `overpass_query`.

## Configuration

Environment variables, set in the `env` block of the MCP client configuration.

| Variable | Default | Description |
| --- | --- | --- |
| `OVERPASS_ENDPOINT` | `https://overpass-api.de/api/interpreter` | Full interpreter URL |
| `OVERPASS_USER_AGENT` | `osm-overpass-mcp/<version> (+repository URL)` | `User-Agent` of every request |
| `OVERPASS_TIMEOUT_MS` | `90000` | Time limit per tool call, retries included |
| `OVERPASS_MAX_RETRIES` | `3` | Retries on HTTP 429, 502 or 504 |
| `OVERPASS_MCP_HOST` | `127.0.0.1` | HTTP transport bind address |
| `OVERPASS_MCP_PORT` | `3000` | HTTP transport port |
| `OVERPASS_MCP_ALLOWED_HOSTS` | unset | Comma-separated hostnames accepted in `Host` and `Origin`; set it when binding beyond loopback |

The default endpoint is a shared public service. It may queue or reject requests
(429, 502, 504, or 406 for a `User-Agent` it does not accept). If that keeps
happening, use another instance:

```jsonc
"env": { "OVERPASS_ENDPOINT": "https://overpass.example.org/api/interpreter" }
```

## Limits and errors

- Results over 200,000 characters are refused. Narrow the query or use `out N;`.
- HTTP 429, 502 and 504 are retried, honouring `Retry-After`. Other errors are
  not retried.
- Many MCP clients give up on a tool call after 60s, before the 90s default.
  Raise the client's timeout or lower `OVERPASS_TIMEOUT_MS`.
- A timeout here may not stop the query on the Overpass side; add `[timeout:N]`
  to the query for that.

## Writing Overpass queries

- [Language Guide](https://wiki.openstreetmap.org/wiki/Overpass_API/Language_Guide)
- [Overpass QL reference](https://wiki.openstreetmap.org/wiki/Overpass_API/Overpass_QL)
- [Examples](https://wiki.openstreetmap.org/wiki/Overpass_API/Overpass_API_by_Example)
- [Overpass Turbo](https://overpass-turbo.eu/), to try queries on a map
