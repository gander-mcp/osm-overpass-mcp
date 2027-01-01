# Development

```sh
npm ci                 # also installs the lefthook git hooks
npm run dev            # run from source with --watch
npm run dev:web        # same over HTTP; hello page at http://127.0.0.1:3000/
npm --prefix docs ci   # once, the documentation site has its own dependencies
npm run dev:docs       # preview it at http://localhost:4321/osm-overpass-mcp/
npm test               # unit, integration and property tests (tests/fuzz/), mocked, no network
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

The `Code` workflow and the `Docs` build also run `npm audit signatures` after
`npm ci`. A missing or invalid registry signature or provenance fails the run.

The `Code` workflow fails on a production dependency whose license is missing or
not on the list in `scripts/check-licenses.ts`. Run it with
`npm sbom --sbom-format cyclonedx --omit dev | node scripts/check-licenses.ts`.
To allow another license, check that it is compatible with AGPL-3.0-only and add
its SPDX identifier to `ALLOWED`.

The `Dependency Review` workflow runs on pull requests to `main`. It fails when a
change adds a dependency with a `moderate` or worse advisory, and lists the
changes with their OpenSSF scores in the job summary.

The `Scorecard` workflow runs OpenSSF Scorecard weekly, on push to `main` and on
demand. Findings go to code scanning and the score is public.

The `Informational` workflow runs daily and on demand. It audits the root package
and `docs/` at `moderate`, scans the published `latest` image with Trivy and
Grype, and blocks nothing. Image findings go to code scanning and show a warning.
GitHub disables the schedule after 60 days without repository activity.

The documentation site is an Astro Starlight project in `docs/`, with pages in
`docs/src/content/docs/`. The `Docs` workflow builds it on pull requests and
publishes it to GitHub Pages from `main`; `npm audit` there also blocks at high.
The repository needs Settings → Pages → Source: **GitHub Actions**.

`docs/package.json` overrides `css-what` and `css-select` to fix advisories that
`svgo` 4.1.0 still pulls in. Remove the `overrides` once `svgo` depends on the
fixed versions.

## Running workflows locally

[`gh act`](https://github.com/nektos/gh-act) runs workflow jobs in Docker, using
the files in your working tree.

```sh
gh extension install nektos/gh-act
gh extension upgrade act
```

```sh
gh act -l   # list the jobs
gh act workflow_dispatch -W .github/workflows/code.yml -j checks \
  -P ubuntu-26.04=catthehacker/ubuntu:act-latest
gh act pull_request -W .github/workflows/docs.yml -j build \
  -P ubuntu-26.04=catthehacker/ubuntu:act-latest
```

Do not run `release.yml`, `publish.yml`, `preview.yml`, `docker.yml` or `registry.yml` this way, and do not pass
a token: they push branches and publish packages. A local run does not replace a
run on GitHub, for example it produces no StepSecurity report.

The `actionlint` job of `workflow.yml` can hang under `act` while it installs
`pyflakes`. Run `uvx --from actionlint-py actionlint` instead.

## Testing against a real Overpass

The local Overpass containers, other map extracts and the MCP Inspector are
described in [docs/src/content/docs/testing.md](docs/src/content/docs/testing.md).

## Releasing

1. Run the `Release` workflow and pick `patch`/`minor`/`major`. It opens a PR
   from `release/X.Y.Z` (version in `package.json` and `server.json`, `CHANGELOG.md`) and starts `Publish` and `Code` on
   that branch.
2. `Publish` tests, then `Build and Pack` packs the package as `@gander-mcp/osm-overpass-mcp`
   and `osm-overpass-mcp`, and `Attest and Stage` stages both tarballs on npm with provenance.
   Only the second job can request an OIDC token, and it installs and builds nothing.
3. When it is green, approve both packages with 2FA: `npm stage list`,
   `npm stage approve <stage-id>`.
4. Then merge the PR with a **merge commit**. `Tag Release` tags `vX.Y.Z`,
   creates the GitHub Release with a tarball and `sbom.json`, and calls `Docker`,
   which pushes `ghcr.io/gander-mcp/osm-overpass-mcp:X.Y.Z` with a provenance
   attestation and a keyless `cosign` signature. Trivy and Grype reports go to code scanning and do not block. Grype findings of Medium severity or higher, or a failed Grype scan, show a warning on the run.
   `Tag Release` also calls `Registry`, which lists the version in the
   [MCP Registry](https://registry.modelcontextprotocol.io) as
   `io.github.gander-mcp/osm-overpass-mcp`. It logs in with GitHub OIDC and needs
   no secret. A failure there does not affect the rest of the release.

If the registry job failed, for example because the npm package was not approved
yet, run `Registry` on the tag (`gh workflow run registry.yml --ref vX.Y.Z`), or
from a branch with `gh workflow run registry.yml --ref <branch> -f version=X.Y.Z`.
It publishes the `server.json` of the tag, so tags without that file cannot be
listed. A listed version cannot be replaced: fix metadata in the next patch. To
upgrade `mcp-publisher`, change `MCP_PUBLISHER_VERSION` in `registry.yml`.

To publish an image again, run `Docker` on its tag, which needs a published GitHub Release
(`gh workflow run docker.yml --ref vX.Y.Z`). To build that tag with the workflow
from a branch, run
`gh workflow run docker.yml --ref <branch> -f version=X.Y.Z`. Such an image is
signed as that branch, so the `cosign verify` command in the usage docs, which
accepts `main` and release tags only, rejects it. After the first
push, make the package public in its GitHub settings.

An approved npm version cannot be replaced. If the PR then cannot be merged
unchanged, release the next patch.

After pushing a fix to the release branch before approving, `npm stage reject` what is staged and
run `Publish` on the branch again. To abandon a release, close the PR, delete the
branch and reject the staged packages.

Required setup: the repository setting "Allow GitHub Actions to create and
approve pull requests", a public repository (provenance), and on npmjs.com a
Trusted Publisher for both packages (GitHub Actions,
`gander-mcp/osm-overpass-mcp`, `publish.yml`, staged publishing allowed).

### Previews

Run the `Preview` workflow on a branch that contains `preview.yml` and pick
`patch`/`minor`/`major` (`gh workflow run preview.yml --ref <branch> -f bump=minor`).
`target` picks what to publish: `docker` (default, the image only), `npm` (the
package only) or `both` (`-f target=both`). Releases always publish everything.
It publishes `X.Y.Z-preview.<run number>` without a commit or a tag. The number is the
run number of the workflow, so it only grows and does not restart for a new version.
As in `Publish`, `Build and Pack` makes the tarball and `Stage on npm` only stages it:

- `@gander-mcp/osm-overpass-mcp` is staged on npm under `preview`. Approve it with
  2FA: `npm stage list`, `npm stage approve <stage-id>`.
- `ghcr.io/gander-mcp/osm-overpass-mcp:X.Y.Z-preview.N` is pushed at once, and
  `:preview` moves to it. `preview` follows the latest run from any branch and
  the image is signed with `cosign` but not scanned. `latest` does not move.

To check a preview image (the release command in the usage docs rejects it):

```sh
cosign verify ghcr.io/gander-mcp/osm-overpass-mcp:X.Y.Z-preview.N \
  --certificate-identity-regexp '^https://github\.com/gander-mcp/osm-overpass-mcp/\.github/workflows/preview\.yml@refs/heads/' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  --certificate-github-workflow-repository gander-mcp/osm-overpass-mcp
```

Start a new run to try again: a re-run keeps the number, which npm refuses.

Required setup: a second Trusted Publisher on `@gander-mcp/osm-overpass-mcp`
(`gander-mcp/osm-overpass-mcp`, `preview.yml`, staged publishing only). Do not allow
direct publishing: anyone who can push can edit `preview.yml` on a branch.

### Blocked outbound traffic

The publishing jobs in `publish.yml`, `docker.yml`, `registry.yml` and `preview.yml` run harden-runner with
`egress-policy: block`. If a run fails to reach a host, open the StepSecurity
report linked in its log, check that the host is expected, and add `host:443` to
`allowed-endpoints` of that job. Other jobs only record their traffic.
