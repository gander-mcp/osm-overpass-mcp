# Development

```sh
npm ci                 # also installs the lefthook git hooks
npm run dev            # run from source with --watch
npm test               # unit + integration tests, mocked, no network
npm run check          # typecheck + lint + test
npm run fix            # Biome autofixes + formatting
npm run build          # compile to dist/
npm run test:smoke     # live test against the official Overpass API
npm run test:local     # tests against the Overpass from compose.yaml
npm run test:inspector # MCP Inspector against the Overpass from compose.yaml
```

`lefthook` runs Biome and typecheck on `pre-commit`, tests on `pre-push`. CI does
not run `test:smoke` or `test:local`; the smoke test can also be started with the
manual, non-blocking `Live Smoke` workflow.

`npm audit` blocks the `Code` workflow. Set the repository variable
`ENFORCE_AUDIT` to `0` to only report advisories.

The documentation site is `docs/`, served by GitHub Pages (Settings → Pages →
Deploy from a branch, `main`, `/docs`).

## Testing against a real Overpass

The local Overpass containers, other map extracts and the MCP Inspector are
described in [docs/testing.md](docs/testing.md).

## Releasing

1. Run the `Release` workflow and pick `patch`/`minor`/`major`. It opens a PR
   from `release/X.Y.Z` (version and `CHANGELOG.md`) and starts `Publish` on
   that branch.
2. `Publish` tests, builds and stages the package on npm with provenance, as
   `@gander-mcp/osm-overpass-mcp` and `osm-overpass-mcp`.
3. When it is green, merge the PR with a **merge commit**. `Tag Release` tags
   `vX.Y.Z` and creates the GitHub Release with a tarball and `sbom.json`.
4. Only after the merge, approve both packages with 2FA: `npm stage list`,
   `npm stage approve <stage-id>`.

After pushing a fix to the release branch, `npm stage reject` what is staged and
run `Publish` on the branch again. To abandon a release, close the PR, delete the
branch and reject the staged packages.

Required setup: the repository setting "Allow GitHub Actions to create and
approve pull requests", a public repository (provenance), and on npmjs.com a
Trusted Publisher for both packages (GitHub Actions,
`gander-mcp/osm-overpass-mcp`, `publish.yml`, staged publishing allowed).
