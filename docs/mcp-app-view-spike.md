# Spike: stock assistant-ui `McpAppView` in the packaged app

Date: 2026-12-19. Base: `main` at e6e9008 (`@assistant-ui/react` 0.15.43, `safe-content-frame` 0.0.34).
Throwaway code only; this note is the sole kept artifact.

## Verdict

**FAIL as stock. Recommendation: 3b (hybrid at most).** Keep the native guest
(`native-app.tsx`, `app-guest.ts`, `app-bridge-config.ts`, `app-frame-transport.ts`,
`src/main/app-frames.mts`). `McpAppView` cannot run in this app without
(a) a forked, self-hosted copy of the Safe Content Frame shim, (b) an `https:` protocol
handler, (c) a wider renderer CSP and (d) a real, non-opaque guest origin.
Each of these either breaks the no-network/opaque-origin model or adds a fork to maintain.

## API

Exported from `@assistant-ui/react`: `McpAppView` (props: `host: McpAppsHost`, `app`,
`input`, `output`, plus `sandbox`, `maxHeight`, `hostInfo`, `hostContext`, `handlers`,
fallbacks) and `McpAppRenderer` (the tool-fallback resource). `McpAppsHost` =
`loadResource/callTool/readResource/listResources`, so host-side routing is explicit.
The frame is `SandboxHost` -> `SafeContentFrame`, which always creates
`<iframe src="https://<hash>-h184756.<shimDomain>/<product>/shim.html?origin=<window.location.origin>">`
with `sandbox="allow-scripts allow-same-origin"` (`allow-same-origin` is always added).
`sandbox.unsafeShimDomain` is the only hook: a bare hostname, always `https`.
There is no opaque-origin, `srcdoc`, custom-scheme or local-shim option.

## Results

Driven with a throwaway build (`npm run pack`) and a Playwright script using the
disposable-profile setup from `scripts/e2e/native-apps.mjs`, `PI_OFFLINE=1`, fixture
HTML and fixture host only. Renderer origin was `file://` (`location.origin`).

| Constraint | Result | Evidence |
|---|---|---|
| Works with stock shim, offline, custom scheme/`file://` origin | FAIL | Default config needs `scf.auiusercontent.com` (network). Serving the real shim bytes locally (fetched once) still fails: `Error: Invalid trusted origin` (`?origin=file%3A%2F%2F`). The shim only accepts `https://`, `http://`, `chrome-extension://` parents. |
| Works with a patched, self-hosted shim | PASS only after 4 patches | Hardcoded domain regex `[.]scf[.]auiusercontent[.]com`; origin allow-list; `postMessage(..., parentOrigin)` throws for `file://`/`null` (needs `"*"`); `event.origin !== trustedOrigin` compares `"null"` with `"file://"`. After all four the frame rendered and the bridge initialised. |
| Offline, no external shim host | PASS (with fork) | `protocol.handle("https", ...)` serving the patched shim for `*.pi-shim.invalid` and 403 for all other hosts; no DNS/network used. Guest `fetch("https://example.com")` blocked by `connect-src 'none'`. |
| Restrictive CSP | FAIL (must widen) | Renderer CSP needed `frame-src https://*.pi-shim.invalid blob:` (the shim navigates its own frame to a `blob:` document; `frame-src` applies to that navigation, first attempt ended in `chrome-error://`). Native app today: `frame-src pi-desktop-app:` only. |
| Opaque origin / isolation | FAIL | Guest origin was `https://<hash>-h184756.pi-shim.invalid` (real origin, `allow-same-origin` forced), native guest is `null`. Docs say isolation between frames holds only for a Public Suffix List domain; `.invalid` is not, so frames are same-site. Guest CSP comes from a host-inserted `<meta>` plus inheritance from the shim response header, not from a header we control per document. |
| contextIsolation/sandbox true, no Node/preload in guest | PASS | Guest probe: `pi=undefined;req=undefined;top=blocked`. |
| Denied navigation/permissions | PASS with caveat | Guest `location.href="https://example.com/"` ended in `chrome-error://`; no new window. This relied on the CSP above and our 403 handler, not on the existing `will-frame-navigate` revocation, which only covers `pi-desktop-app:` frames and would need extending to `https:`/`blob:` guests. |
| No arbitrary guest access to Pi tools | PASS | All tool calls go through `host.callTool`: `denied` -> `Tool not available`, `refresh` -> fixture result `72`. Only what the host function allows is reachable. Defaults to review: `openLink` falls back to `window.open`, `sendMessage` writes into the composer unless handlers are supplied. |
| Renders in collapsed tool group | PASS (simulated) | Mounted inside a collapsible: unmounted when collapsed (1 frame), remounted and re-initialised when reopened (new hashed origin per mount, state not preserved). Not run inside the real tool-fallback group (no real MCP tool part in the fixture). |
| App-initiated calls to explicit host handlers | PASS | See tool row; `handlers` and `host` are host-owned. |
| Token-driven styling projected | PASS | `hostContext={{theme, styles:{variables}}}` arrived in the guest `ui/initialize` result (`--color-background-primary: #123456`). The existing token projection (`readGuestAppearance`) would map onto it. |

Screenshots were inspected during the spike (frame rendered, guest text visible) and
then discarded with the throwaway build.

## Exact changes `McpAppView` would need

1. Ship a forked `shim.html` (22 KB, Closure-derived, version-pinned to
   `PRODUCT_HASH` `h184756`) with the four patches above; re-sync on every
   `safe-content-frame` bump.
2. `protocol.handle("https", ...)` in main for the shim host, denying every other host.
   This touches the session default for https and must never fall through.
3. Renderer CSP: `frame-src https://*.<shim-host> blob:`.
4. Extend `will-frame-navigate`/lease revocation to the https/blob guest.
5. Accept a real-origin guest with `allow-same-origin` and a non-PSL shim domain,
   i.e. a weaker boundary than today's opaque origin plus header CSP.

## Recommendation

- **3b: keep the native guest.** It already provides opaque origin, header CSP,
  per-lease revocation and an `AppBridge` host, with none of the above forks.
- Adopt only fitting interfaces from upstream: the `McpAppsHost` shape
  (`loadResource/callTool/readResource/listResources`) and the `hostContext`
  style-variable convention as the contract for #358, rendered by our own guest.
  If upstream later adds a local/opaque-origin sandbox option (no shim, no https
  parent requirement), re-run this spike before reconsidering 3a.
- Files that could be deleted under 3a: none worth deleting now. Under a future 3a they
  would be `src/renderer/native-app.tsx` (MCP part only), `app-frame-transport.ts`,
  and part of `app-guest.ts`, but `app-frames.mts` and `FRAME_CSP` would remain
  for Live UI/native apps, so the saving is small compared with the fork cost.
