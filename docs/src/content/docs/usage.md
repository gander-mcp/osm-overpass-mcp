---
title: Usage
---

An [MCP](https://modelcontextprotocol.io) server that lets an LLM client run
OpenStreetMap [Overpass API](https://wiki.openstreetmap.org/wiki/Overpass_API)
queries. [Source on GitHub](https://github.com/gander-mcp/osm-overpass-mcp).

## Install

Requires **Node.js >= 26**. Nothing to install up front, `npx` downloads the package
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

### Public server

No installation needed. Connector URL:
`https://osm-overpass-mcp.gander.tools/mcp` (tool: `overpass_query`).

```sh
claude mcp add --transport http overpass https://osm-overpass-mcp.gander.tools/mcp
```

It has no authentication and no availability guarantee. Your queries pass through
this server, so do not put private data in them.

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

Open `http://127.0.0.1:3000/` in a browser to see a hello page with the
`claude mcp add` command for the address you used.

**The HTTP transport has no authentication.** To expose it beyond localhost, see
[Behind a reverse proxy](#behind-a-reverse-proxy).

## The `overpass_query` tool

| Argument | Default | Description |
| --- | --- | --- |
| `query` | none (required) | Overpass QL query, e.g. `node[amenity=pharmacy](50.0,19.9,50.1,20.0);out;` |
| `geojson` | `false` | `false` returns the Overpass response as is; `true` returns a GeoJSON `FeatureCollection` |

`geojson: true` needs `[out:json]` and geometry in the output (`out geom;`,
`out center;` or `out;>;out skel;`), e.g. `[out:json];node(1);out geom;`.

If a query runs out of time or memory on the Overpass side, `geojson: true` returns
an error. `geojson: false` does not: check the `remark` field. `[out:csv]` has no `remark`, so
an aborted query only looks short or empty.

### Map view

Clients that support [MCP Apps](https://modelcontextprotocol.io/extensions/apps/overview),
such as claude.ai and Claude Desktop, can show a result on a map. The query needs
`[out:json]` and geometry in the output; `geojson: true` is not required. Select a
feature to see its tags. Other clients get the same text result as before.

The map loads Leaflet and the MCP Apps library from `cdn.jsdelivr.net` and map tiles
from `tile.openstreetmap.org`. These requests go from your client, so both services
see your IP address, and the tile server learns which area you look at. This also
applies when you use your own Overpass endpoint.

## Example prompts

Type, for example:

- Find pharmacies open 24/7 in central Warsaw and list their names and addresses.
- Show free public toilets in central Warsaw on a map.
- How many defibrillators (AED) are there in central Warsaw?
- Find Greek restaurants in Warsaw and list their names and addresses.

## Server version

Read the resource `osm-overpass-mcp://version` to get the version of the running
server, as plain text. How to read a resource depends on your client.

## Configuration

Environment variables, set in the `env` block of the MCP client configuration.

| Variable | Default | Description |
| --- | --- | --- |
| `OVERPASS_ENDPOINT` | `https://overpass-api.de/api/interpreter` | Full interpreter URL, `http` or `https`, without a user name or password. Redirects are not followed, so set the final URL |
| `OVERPASS_USER_AGENT` | `osm-overpass-mcp/<version> (+repository URL)` | `User-Agent` of every request |
| `OVERPASS_TIMEOUT_MS` | `55000` | Time limit per tool call, retries included |
| `OVERPASS_MAX_RETRIES` | `3` | Retries on HTTP 429, 502 or 504 |
| `OVERPASS_MCP_HOST` | `127.0.0.1` | HTTP transport bind address |
| `OVERPASS_MCP_PORT` | `3000` | HTTP transport port |
| `OVERPASS_MCP_ALLOWED_HOSTS` | loopback names | Comma-separated hostnames accepted in `Host` and `Origin` |
| `OVERPASS_MCP_MAX_CONCURRENT` | `2` | HTTP only: tool calls running against Overpass at once, all clients together; `0` turns the limit off |
| `OVERPASS_MCP_MAX_QUEUE` | `16` | HTTP only: calls that may wait for a free slot; more are refused as busy |
| `OVERPASS_MCP_MAX_PER_CLIENT` | `4` | HTTP only: tool calls of one client address running or waiting at once; `0` turns the limit off |
| `OVERPASS_MCP_IP_INTERVAL_MS` | `0` (off) | HTTP only: minimum time between tool calls of one client address |
| `OVERPASS_MCP_TRUST_PROXY` | `0` (off) | HTTP only: number of proxies in front of the server; the client is that many entries from the right of `X-Forwarded-For` (`true` means 1) |

The default endpoint is a shared public service. It may queue or reject requests
(429, 502, 504, or 406 for a `User-Agent` it does not accept). If that keeps
happening, use another instance:

```jsonc
"env": { "OVERPASS_ENDPOINT": "https://overpass.example.org/api/interpreter" }
```

## Behind a reverse proxy

The HTTP transport listens on `127.0.0.1:3000` and accepts only loopback names
(`localhost`, `127.0.0.1`, `[::1]`). In a container, set two variables:

- `OVERPASS_MCP_HOST=0.0.0.0`, so the proxy can reach the server.
- `OVERPASS_MCP_ALLOWED_HOSTS`, the public names clients use.

The list applies to both `Host` and `Origin`, on every bind address. Ports are
ignored. It replaces the loopback names, so add `localhost` to it if a local
health check needs it (the [Docker image](#docker-image) does not). A browser-based client on another domain needs that
domain in the list too. Other names get `403`.

**The server has no authentication.** Anyone who can reach the public name can
use it, unless the proxy or tunnel restricts access.

All users of your server share its one address towards Overpass, which limits
requests per address. The server can limit its clients itself; the limits count
only tool calls (the handshake and listing are never limited). The concurrency
limit and the cap per address are on by default, the interval per address is off:

- `OVERPASS_MCP_MAX_CONCURRENT` (default 2) caps the calls that run at once.
  Extra calls wait in a queue of `OVERPASS_MCP_MAX_QUEUE` (default 16), and the
  wait counts against `OVERPASS_TIMEOUT_MS`. Addresses take turns: the second
  waiting call of one address starts after the first of every other. A full queue
  makes room for an address that holds fewer running and waiting calls than
  another: the latest waiting call of the address holding the most gets the "busy"
  error. Otherwise the new call gets it at once. With your own Overpass instance you can raise both, or set
  `OVERPASS_MCP_MAX_CONCURRENT=0` to remove the limit.
- One address runs at most one call less than `OVERPASS_MCP_MAX_CONCURRENT`, and
  at least one; its other calls wait without holding back other addresses. With
  the default 2, the calls of one client run one after another.
- `OVERPASS_MCP_MAX_PER_CLIENT` (default 4) refuses a call from an address that
  already has this many running or waiting, also within one batch.
- `OVERPASS_MCP_IP_INTERVAL_MS` refuses a call that comes sooner than this after
  the last accepted call of the same address, with the seconds to wait.
- Behind a proxy every client has the proxy's address, so they would all share
  one cap and one interval. Users behind one public address share them too. Set `OVERPASS_MCP_TRUST_PROXY` to the number of proxies in front
  of the server. Each proxy appends the address it saw to `X-Forwarded-For`, so
  the client is the entry that many places from the right; entries to its left
  can be forged and are never used. One proxy gives `1`; Cloudflare in front of
  Traefik gives `2`. A header with fewer entries falls back to the connection
  address. Set it only when the server can be reached through the proxies alone.
  To find the number, put a `traefik/whoami` container behind the same route and
  read its `X-Forwarded-For`: your address is the entry to count.

An IPv6 client counts as its whole /64 network. The counters live in one process, so several replicas each count on their own.
You can also limit requests per client at the proxy, as the Traefik and nginx
examples do, both their rate and how many are open at once. The Caddy and
DockFlare examples limit neither.

The server also has fixed limits, for every request:

- A request body over 256 KiB gets `413`.
- A batch that cancels one of its own requests gets `400`.
- `subscriptions/listen` is refused: the server publishes no change events.
- At most 256 connections are open at once; more are closed.
- With `OVERPASS_MCP_TRUST_PROXY` at 0, one client address (an IPv6 /64) holds at
  most 32 of them; loopback addresses are exempt. Behind a proxy, set the
  variable: otherwise all clients share the proxy's 32. Docker's userland proxy
  can also show every client as one bridge address.
- With a trusted proxy, the cap is on requests in progress instead: one client
  address has at most 32, and more get `429`. A request from a loopback address
  without `X-Forwarded-For`, such as the health check, is exempt. Many addresses
  can still fill all 256 connections.
- A request not fully received within 30 seconds closes its connection. A tool
  call may take longer than that.
- A response still open 30 seconds after `OVERPASS_TIMEOUT_MS` has passed
  closes its connection, keep-alive data or not.

The examples serve `https://mcp.example.com/mcp`; replace the name with yours.

### Docker image

Each release publishes `ghcr.io/gander-mcp/osm-overpass-mcp` for `linux/amd64`,
tagged with the version; `latest` is the newest release. The Traefik and nginx
examples pin a version: to update, change it and run `docker compose up -d`.

To check that an image was built by this repository's workflow:

```sh
gh attestation verify oci://ghcr.io/gander-mcp/osm-overpass-mcp:0.9.0 \
  --repo gander-mcp/osm-overpass-mcp \
  --cert-identity-regex '^https://github\.com/gander-mcp/osm-overpass-mcp/\.github/workflows/docker\.yml@refs/(heads/main|tags/v[0-9]+\.[0-9]+\.[0-9]+)$'
```

Images are also signed with keyless [Sigstore cosign](https://docs.sigstore.dev/).
To verify the signature without the GitHub CLI:

```sh
cosign verify ghcr.io/gander-mcp/osm-overpass-mcp:0.9.0 \
  --certificate-identity-regexp '^https://github\.com/gander-mcp/osm-overpass-mcp/\.github/workflows/docker\.yml@refs/(heads/main|tags/v[0-9]+\.[0-9]+\.[0-9]+)$' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  --certificate-github-workflow-repository gander-mcp/osm-overpass-mcp
```

Keep the last flag: without it, an image that another repository signed through
this workflow passes too.

To run unreleased code, build the image yourself from a clone:
`docker build -t osm-overpass-mcp .`

The image serves HTTP on port 3000 and already sets `OVERPASS_MCP_HOST=0.0.0.0`.
Its health check requests `/health` on `127.0.0.1` and does not contact Overpass, so:

- If you set `OVERPASS_MCP_HOST` to one specific address, the container shows as
  unhealthy. Keep `0.0.0.0` or `::`.
- For stdio there is no HTTP server to check:
  `docker run -i --no-healthcheck ghcr.io/gander-mcp/osm-overpass-mcp --transport stdio`.

### Traefik

For a Traefik instance that already runs with the Docker provider. The entry
point and certificate resolver names must match yours, and Traefik must share a
network with the service. Traefik sends no traffic to the container until it
is healthy. It needs Traefik 3.2 or newer: an older one does not know
`ipv6subnet`. Docker Engine 29 also needs Traefik 3.6.1 or newer for the Docker
provider.

```yaml
services:
  osm-overpass-mcp:
    image: ghcr.io/gander-mcp/osm-overpass-mcp:0.9.0
    restart: unless-stopped
    environment:
      OVERPASS_MCP_ALLOWED_HOSTS: mcp.example.com
      # One proxy in front, so the last X-Forwarded-For entry is the client.
      OVERPASS_MCP_TRUST_PROXY: "1"
    labels:
      traefik.enable: "true"
      traefik.http.routers.osm-overpass-mcp.rule: Host(`mcp.example.com`)
      traefik.http.routers.osm-overpass-mcp.entrypoints: websecure
      traefik.http.routers.osm-overpass-mcp.tls.certresolver: letsencrypt
      traefik.http.services.osm-overpass-mcp.loadbalancer.server.port: "3000"
      # Per client IP, or per /64 for IPv6. One tool call takes a few HTTP requests.
      traefik.http.routers.osm-overpass-mcp.middlewares: osm-overpass-mcp-limit,osm-overpass-mcp-inflight
      traefik.http.middlewares.osm-overpass-mcp-limit.ratelimit.average: "30"
      traefik.http.middlewares.osm-overpass-mcp-limit.ratelimit.period: 1m
      traefik.http.middlewares.osm-overpass-mcp-limit.ratelimit.burst: "20"
      traefik.http.middlewares.osm-overpass-mcp-limit.ratelimit.sourcecriterion.ipstrategy.depth: "0"
      traefik.http.middlewares.osm-overpass-mcp-limit.ratelimit.sourcecriterion.ipstrategy.ipv6subnet: "64"
      # Requests open at once per client IP; without ipstrategy it would count per host name.
      traefik.http.middlewares.osm-overpass-mcp-inflight.inflightreq.amount: "10"
      traefik.http.middlewares.osm-overpass-mcp-inflight.inflightreq.sourcecriterion.ipstrategy.depth: "0"
      traefik.http.middlewares.osm-overpass-mcp-inflight.inflightreq.sourcecriterion.ipstrategy.ipv6subnet: "64"
```

### DockFlare

For a running [DockFlare](https://github.com/chrispybacon-dev/dockflare), which
publishes the service through a Cloudflare Tunnel. The network is the one its
`cloudflared` agent is on.

```yaml
services:
  osm-overpass-mcp:
    image: node:26-slim
    restart: unless-stopped
    user: node
    working_dir: /home/node
    command: ["npx", "-y", "@gander-mcp/osm-overpass-mcp@0.9.0", "--transport", "http"]
    environment:
      NPM_CONFIG_CACHE: /tmp/.npm
      OVERPASS_MCP_HOST: 0.0.0.0
      OVERPASS_MCP_ALLOWED_HOSTS: mcp.example.com
      # One proxy in front, so the last X-Forwarded-For entry is the client.
      OVERPASS_MCP_TRUST_PROXY: "1"
    networks:
      - cloudflare-net
    labels:
      dockflare.enable: "true"
      dockflare.hostname: mcp.example.com
      dockflare.service: http://osm-overpass-mcp:3000

networks:
  cloudflare-net:
    external: true
```

This example does not limit concurrent requests per client; only the server's cap
of 32 applies. Add a Cloudflare
[rate limiting rule](https://developers.cloudflare.com/waf/rate-limiting-rules/)
for the host name. It slows a client that sends many requests, but does not cap
how many it holds open.

This is public. A [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/access-controls/)
policy can restrict it, but not every MCP client can complete an interactive
login.

### Caddy

A complete stack. Point the DNS name at the host and open ports 80 and 443;
Caddy gets the certificate itself. It reads a request body before it connects to
the server and gives the client 10 seconds to send it, so a stalled upload holds
no server connection. This example does not limit requests per client; only the
server's cap on requests in progress applies. It needs Docker Engine 27 or newer
on Linux: the stack's network has IPv6 enabled, so that IPv6 clients keep their
own addresses.

```yaml
services:
  osm-overpass-mcp:
    image: node:26-slim
    restart: unless-stopped
    user: node
    working_dir: /home/node
    command: ["npx", "-y", "@gander-mcp/osm-overpass-mcp@0.9.0", "--transport", "http"]
    environment:
      NPM_CONFIG_CACHE: /tmp/.npm
      OVERPASS_MCP_HOST: 0.0.0.0
      OVERPASS_MCP_ALLOWED_HOSTS: mcp.example.com
      # One proxy in front, so the last X-Forwarded-For entry is the client.
      OVERPASS_MCP_TRUST_PROXY: "1"

  caddy:
    image: caddy:2
    restart: unless-stopped
    ports:
      - "80:80"
      - "443:443"
    configs:
      - source: caddyfile
        target: /etc/caddy/Caddyfile
    volumes:
      - caddy-data:/data

networks:
  default:
    enable_ipv6: true

configs:
  caddyfile:
    content: |
      {
        servers {
          timeouts {
            read_body 10s
          }
        }
      }

      mcp.example.com {
        reverse_proxy osm-overpass-mcp:3000 {
          # Above the server's 256 KiB body limit, so it still answers 413.
          request_buffers 512KiB
        }
      }

volumes:
  caddy-data:
```

### nginx

A complete stack. Point the DNS name at the host, open port 443 and put the
certificate and key for that name in `certs/fullchain.pem` and
`certs/privkey.pem`; this stack does not obtain or renew them. It needs Docker
Engine 27 or newer on Linux: the stack's network has IPv6 enabled, so that IPv6
clients keep their own addresses. In the inline config `$$` is Compose syntax for
`$`.

```yaml
services:
  osm-overpass-mcp:
    image: ghcr.io/gander-mcp/osm-overpass-mcp:0.9.0
    restart: unless-stopped
    environment:
      OVERPASS_MCP_ALLOWED_HOSTS: mcp.example.com
      # One proxy in front, so the last X-Forwarded-For entry is the client.
      OVERPASS_MCP_TRUST_PROXY: "1"

  nginx:
    image: nginx:1
    restart: unless-stopped
    depends_on:
      osm-overpass-mcp:
        condition: service_healthy
    ports:
      - "443:443"
    configs:
      - source: nginx-conf
        target: /etc/nginx/conf.d/default.conf
    volumes:
      - ./certs:/etc/nginx/certs:ro

networks:
  default:
    enable_ipv6: true

configs:
  nginx-conf:
    content: |
      # An IPv4 client is its address; an IPv6 client owns its whole /64, the
      # first four groups. "::" stands for a run of zero groups.
      map $$remote_addr $$client_net {
        default $$remote_addr;
        ~^(?<net>[0-9a-f]+:[0-9a-f]+:[0-9a-f]+:[0-9a-f]+): $$net;
        ~^(?<net>[0-9a-f]+:[0-9a-f]+:[0-9a-f]+):: $$net:0;
        ~^(?<net>[0-9a-f]+:[0-9a-f]+):: $$net:0:0;
        ~^(?<net>[0-9a-f]+)::(?<fourth>[0-9a-f]+):[0-9a-f]+:[0-9a-f]+:[0-9a-f]+:[0-9a-f]+ $$net:0:0:$$fourth;
        ~^(?<net>[0-9a-f]+):: $$net:0:0:0;
      }

      # Per client. One tool call takes a few HTTP requests.
      limit_req_zone $$client_net zone=mcp:10m rate=30r/m;
      limit_conn_zone $$client_net zone=mcp-conn:10m;

      server {
        listen 443 ssl;
        listen [::]:443 ssl;
        server_name mcp.example.com;
        ssl_certificate /etc/nginx/certs/fullchain.pem;
        ssl_certificate_key /etc/nginx/certs/privkey.pem;

        # Docker DNS: finds the server again after its container is recreated.
        # IPv4 only, as the server does not listen on IPv6.
        resolver 127.0.0.11 valid=10s ipv6=off;

        location / {
          limit_req zone=mcp burst=20 nodelay;
          limit_req_status 429;
          # Requests open at once per client.
          limit_conn mcp-conn 10;
          limit_conn_status 429;

          set $$upstream http://osm-overpass-mcp:3000;
          proxy_pass $$upstream;
          proxy_http_version 1.1;
          proxy_set_header Host $$host;
          # nginx does not add it by itself; a client's own value must not pass as the address.
          proxy_set_header X-Forwarded-For $$proxy_add_x_forwarded_for;
          proxy_set_header X-Forwarded-Proto $$scheme;
          # Pass streamed responses through at once.
          proxy_buffering off;
          # Longer than the 55s a tool call may take.
          proxy_read_timeout 75s;
        }
      }
```

## Limits and errors

- Results over 200,000 characters are refused. Narrow the query or use `out N;`.
- With `geojson: true`, an Overpass response over 500,000 characters is refused
  before conversion.
- A GeoJSON conversion that takes over 5 seconds, outlasts the call's time limit
  or needs too much memory is stopped:
  `geojson: true` returns an error, and a raw result comes without map data.
- A raw result whose GeoJSON is over 1,000,000 characters also comes without map data.
- HTTP 429, 502 and 504 are retried, honouring `Retry-After`. Other errors are
  not retried.
- The default time limit, 55s, is below the 60s after which many MCP clients give
  up. If you raise `OVERPASS_TIMEOUT_MS`, raise the client's timeout too.
- Overpass responses over 10 MB are refused without being read further.
- A timeout here may not stop the query on the Overpass side; add `[timeout:N]`
  to the query for that.
- The server's limits do not cover such abandoned queries: a call that was
  cancelled or timed out frees its slot while Overpass may still be working. A
  self-hosted Overpass needs its own rate and resource limits.

## Writing Overpass queries

- [Language Guide](https://wiki.openstreetmap.org/wiki/Overpass_API/Language_Guide)
- [Overpass QL reference](https://wiki.openstreetmap.org/wiki/Overpass_API/Overpass_QL)
- [Examples](https://wiki.openstreetmap.org/wiki/Overpass_API/Overpass_API_by_Example)
- [Overpass Turbo](https://overpass-turbo.eu/), to try queries on a map
