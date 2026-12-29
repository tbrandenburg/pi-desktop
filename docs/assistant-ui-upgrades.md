# assistant-ui source upgrades

Following [Agentilogue's two-check design](https://github.com/tbrandenburg/agentilogue/blob/main/docs/assistant-ui-upgrades.md), the desktop protects **all** copied registry sources, including UI helpers, stylesheet and license. No formatter or additional dependency is needed: our copies are byte-identical to upstream.

- `make assistant-ui-drift-check`: offline check of actual file bytes against upstream Git blob IDs, inventory completeness, zero local patches and exact package/tag pins.
- `make assistant-ui-upstream-check`: also fetches the two reviewed release tags and compares every recorded path/blob to the latest stable npm `@assistant-ui/react` tag. The upstream checkout is a temporary Git repository; no upstream code is executed or copied automatically. Missing or changed blobs fail; a newer release with unchanged blobs passes.

Both run as independent CI checks on PRs and main pushes. The maintainer should require **assistant-ui copied-source drift** and **assistant-ui upstream diff** in branch protection. The latter is intentionally network-dependent and may fail when upstream releases new registry source: review the release rather than bypassing it.

## Upgrade procedure

1. Confirm published package versions and peer compatibility. Fetch the exact upstream release tags; do not copy from `main` or the moving live registry.
2. Review upstream differences; update the exact npm pins and lockfile, the copied files and `docs/assistant-ui-source.json` together. The manifest records paths, both exact release commits, release tags and the original Git blob IDs. Both release trees must independently match every recorded blob, even if the commits differ. For React 0.16.1 and Pi adapter 0.0.43, both tags point at the same commit; all 36 copied blobs match, including updated attachment, thread list and thread components. The Pi adapter declares React ^0.15.22 || ^0.16.0 and Pi >=0.80.8; exercise compatibility with the pinned Pi 1.10.0 in CI before merging. Do not accept divergent registry trees without a separate reviewed provenance change.
3. Keep application wiring outside the vendor directory; do not patch copied components. Preserve the upstream license.
4. Run both drift checks, `npm ci`, `npm run check`, `make audit`, `make test`, `npm run probe`, and the packaged smoke; inspect fresh screenshots and exercise authenticated chat when upgrading the runtime.

The stock thread transitively imports attachment, reasoning, file/media and tool components even when capabilities are disabled. Removing those files requires changing the stock thread; do not fork the UI just to reduce the line count.
