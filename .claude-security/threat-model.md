Claude wrote or updated this file from the sources that it names. Where it says that a thing is absent, closed or not set, it speaks of those sources alone.

## system

**Purpose.** An MCP server that runs OpenStreetMap Overpass API queries and returns the raw response or GeoJSON (README.md:3-8). One tool, `overpass_query` (src/tool.ts:22).

**Parts.**
- stdio and Streamable HTTP transports (src/index.ts:57-128).
- Overpass client (src/overpass.ts).
- GeoJSON conversion in a worker thread (src/geojson.ts, src/geojson-worker.ts).
- HTTP client limits (src/limits.ts).
- MCP Apps map view (src/map.ts).
- HTTP hello page (src/landing.ts) and `/health` (src/index.ts:101).
- Prompts (src/prompts.ts).
- Documentation site (docs/) and release workflows (.github/workflows/).

**Whom it trusts.** The owner says the system trusts the Overpass endpoint, a reverse proxy, and the CDN and tile server.
- The Overpass response goes to the MCP client (src/tool.ts:158-186).
- With `OVERPASS_MCP_TRUST_PROXY` above 0, the client address comes from `X-Forwarded-For` (src/limits.ts:37-42).
- The map view loads from `cdn.jsdelivr.net` and `tile.openstreetmap.org` (src/map.ts:6-14).

**How it is built.**
- TypeScript on Node.js 26 or newer (package.json:36-38), with Hono, the MCP SDK, zod and osm2geojson-lite (package.json:69-76).
- The container runs as user `node`, serves HTTP and sets `OVERPASS_MCP_HOST=0.0.0.0` (Dockerfile:10,20,24-25).

## adversaries

The owner says the deployed system can be reached by anyone on the internet, from the same computer only, and through one's own proxy.
- README.md:26-34 names a public server, `https://osm-overpass-mcp.gander.tools/mcp`, with no authentication.

**Who.**
- An anonymous HTTP client.
- A web page in a user's browser that targets a local server.
- An MCP client or a model that sends hostile Overpass QL.
- Anyone who edits OpenStreetMap: tag values reach the model and the map view (src/map.ts:18).
- A hostile or compromised Overpass endpoint, CDN or tile server.
- A contributor or a compromised dependency that targets the release workflows.

**Entry points.**
- `/mcp`, all methods (src/index.ts:90-100; path fixed at src/config.ts:115).
- `GET /health` (src/index.ts:101).
- `GET /` (src/index.ts:102-107).
- stdio (src/index.ts:58).
- Tool arguments `query` and `geojson` (src/tool.ts:36-48).
- Overpass response body (src/overpass.ts:93).
- `Host`, `Origin`, `X-Forwarded-For` and `X-Forwarded-Proto` headers.
- Environment variables (src/config.ts:92-146).
- Pull requests and manual workflow runs (.github/workflows/).

## assets

**Trust boundaries.**
- **Host and Origin:** lists passed to `createMcpHonoApp`, loopback names by default (src/index.ts:77-83).
- **Request size and time:** body 256 KiB, 256 connections, 30 s request timeout, response deadline (src/index.ts:25-27,86-93,115,127).
- **Per-client connections:** at most 32 without a trusted proxy; loopback is exempt (src/limits.ts:46,57-70).
- **Tool call limits:** HTTP only (src/index.ts:58,65-71; src/limits.ts:105-163).
- **Outbound:** endpoint must be http(s) without credentials (src/config.ts:73-81); redirects are not followed (src/overpass.ts:82); responses are cut off at 10 MB (src/overpass.ts:10,161-171).
- **Results:** 200,000 characters (src/tool.ts:14,74-80); GeoJSON input 500,000 (src/tool.ts:20,167).
- **Conversion:** 5 s, 512 MB, relation point budget, cycle refusal (src/geojson.ts:5-6,44,108-181,277-320).
- **Map view:** tags reach the DOM through `textContent` (src/map.ts:59-65); CDN files carry integrity hashes (src/map.ts:25-27).
- **Hello page:** Hono `html` template; the URL comes from the request (src/landing.ts:42-43; src/index.ts:102-106).
- **Releases:** build and OIDC staging are separate jobs (.github/workflows/publish.yml:19-94); the tag step compares the merged commit with the staged one (.github/workflows/tag-release.yml:66-76); `mcp-publisher` is verified with cosign (.github/workflows/registry.yml:115-119).

**Worth protecting.** The owner names server availability, the release chain and query privacy.
- Server availability [src/limits.ts; src/geojson.ts]
- Published npm packages, ghcr.io images and the MCP Registry entry [DEVELOPMENT.md:86-101]
- Workflow `GITHUB_TOKEN` and OIDC identity [.github/workflows/publish.yml:92-94; docker.yml:35-40]
- Privacy of users' queries [README.md:33-34]
- Client addresses held in memory by the limiter [src/limits.ts:92-97]

## out-of-scope

What follows reports the repository's own statements and exempts nothing from the audit.
- The HTTP transport has no authentication (PRODUCT.md:38; docs/src/content/docs/usage.md:171-172).
- The public server has no availability guarantee; do not put private data in queries (README.md:33-34).
- Fixes are released for the latest version only (SECURITY.md:21).
- The deployer should set `OVERPASS_MCP_TRUST_PROXY` only when the server can be reached through the proxies alone (usage.md:200).
- With a trusted proxy there is no connection cap, so the proxy should limit open requests (usage.md:218).
- Many addresses can still fill all 256 connections (usage.md:219).
- Abandoned queries may keep running on Overpass; a self-hosted instance needs its own limits (usage.md:484-486).
- The DockFlare and Caddy examples do not limit concurrent requests per client (usage.md:207,334).
- The map view shows the client's IP to the CDN and tile server, and the viewed area to the tile server (usage.md:112-115).
- Anyone who can push can edit `preview.yml` on a branch (DEVELOPMENT.md:159).

## production

- `src/`: server code, built into `dist/` for the package and the image (Dockerfile:6-7,18).
- `docker/`: container health check (Dockerfile:19).
- `.github/`: CI, release and publishing workflows.
- `docs/`: documentation site published to GitHub Pages (.github/workflows/docs.yml:66-85).
- `scripts/`: license check and limit probe.
- `tests/`: tests.
- `openspec/`: change proposals and specs.
- `.claude/`, `.ck/`, `.idea/`, `.impeccable/`: tool settings and caches.
- `node_modules/`: installed dependencies.

`compose.yaml` runs a local Overpass and the server from source, both published on 127.0.0.1 (compose.yaml:7,29); docs/src/content/docs/testing.md:5 describes it for testing.

## facts

- **Language:** TypeScript (ES modules).
- **Escaping:** `hono/html` on the hello page; `textContent` in the map view.
- **Serialization:** Overpass body parsed with `JSON.parse` in the worker (src/geojson.ts:186).
- **Server instances:** a factory is passed to `createMcpHandler`; `maxSubscriptions: 0` (src/index.ts:71-75).
- **Defaults that change exposure:** host 127.0.0.1, port 3000 (src/config.ts:13); the image uses 0.0.0.0 (Dockerfile:10). Max concurrent 2, queue 16, per client 4, interval 0, trusted proxies 0 (src/config.ts:122-144). Default endpoint `https://overpass-api.de/api/interpreter` (src/config.ts:4).
- **Routes:** src/index.ts:90-107.
- **Permission checks:** Host/Origin (src/index.ts:77-83); limits (src/limits.ts); `release.yml` runs only from `main` (line 24); `docker.yml` and `registry.yml` check the repository name (lines 33).
- **Upstream errors:** up to 200,000 characters of the raw body go back to the caller (src/tool.ts:158-163).

Not read: some files whose names mark secrets; `openspec/`, `node_modules/`, `.claude/`, `.ck/`, `.idea/`, `.impeccable/`; the test files; `docs/` apart from usage.md and testing.md; the scorecard, dependency-review and informational workflows.
