# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

People who work with OpenStreetMap data (mappers, analysts) and want to query it
through an LLM client instead of writing and running every Overpass QL query by hand.

## Product Purpose

An MCP server that lets an LLM client run Overpass API queries and get back the
raw response or GeoJSON. The visual surfaces are the documentation/landing page
in `docs/`, served by GitHub Pages, the HTTP hello page, and the result map shown
by MCP Apps clients.

## Positioning

- Thin and faithful: one tool, `overpass_query`, returning the raw Overpass
  response or GeoJSON, with no hidden processing.
- Works with any Overpass endpoint, including a self-hosted local one.
- Verifiable supply chain: npm provenance, attestations, SBOM, staged publishing.
- One-command start with `npx` or `bunx --bun`, over stdio or HTTP.

## Operating Context

Used from MCP clients such as Claude Code and Claude Desktop. Configured through
environment variables. The default endpoint is a shared public service that may
queue or reject requests.

## Capabilities and Constraints

- Requires Node.js >= 26 or Bun.
- The HTTP transport has no authentication.
- Results over 200,000 characters are refused.
- Published as `@gander-mcp/osm-overpass-mcp` and `osm-overpass-mcp`.
- License: AGPL-3.0-only.

## Evidence on Hand

- `README.md`, `index.md`, `usage.md` and `testing.md` in `docs/src/content/docs/`, `CHANGELOG.md`.
- Example prompts: “Find pharmacies open 24/7 in central Warsaw and list their
  names and addresses.”, “Show free public toilets in central Warsaw on a map.”,
  “How many defibrillators (AED) are there in central Warsaw?” and
  “Find Greek restaurants in Warsaw and list their names and addresses.”
- No screenshots, logo, testimonials or usage figures. Do not invent them.

## Product Principles

1. Return what Overpass returns; make any transformation opt-in.
2. Keep the first run to one command.
3. State limits and risks plainly (no HTTP auth, shared endpoint, size cap).
4. Claim only what a user can verify.
