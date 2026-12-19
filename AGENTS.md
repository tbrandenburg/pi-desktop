# AGENTS.md — Pi Desktop

## Scope and architecture

- This repository is a small standalone Electron integrator of Pi and assistant-ui, not an agent or UI framework. Delete duplicated application logic instead of porting it.
- Use the published `@assistant-ui/react-pi` browser runtime and `@assistant-ui/react-pi/node` client. Pi SDK owns model selection, credentials, sessions, tools and the agent loop. Assistant-ui owns message projection, rendering, composer, and thread list.
- Use the stock registry components in `src/renderer/upstream`. They are pinned byte-for-byte to the commit in `docs/assistant-ui-source.json`; never casually fork or reformat them. Copy updates from the matching upstream release, keep source/license attribution, and document any necessary patch. Host glue belongs outside that directory.
- Keep Electron host responsibilities small: native workspace selection, validated IPC, package lifecycle, and unsupported free-standing extension UI. No HTTP/WebSocket server, fake browser bridge, new credential store, custom chat store, or parallel runtime.
- Keep provider-specific and tool-specific extensions outside this repository's desktop branch. The official build ships no third-party or user extensions. Small desktop-native integration extensions (such as Live UI) may use the existing Pi SDK and host contribution registry; do not bundle unrelated tools. Customized distributions may supply optional native defaults via packaged resources (`docs/distributions.md`); do not add a custom extension loader or installer.

- Live UI is a thin model-callable adapter to existing desktop contribution primitives, not a generative UI framework or interoperability protocol. Keep it domain-neutral and reuse the shared registry, validation, renderer and lifecycle. Do not introduce a custom component language, domain-specific widgets, executable UI payloads or parallel UI state management. Prefer native Pi extensions for programmable behavior and established standards for richer graphical interfaces when justified by a concrete need. Native app contributions reuse the existing five widget locations, a bounded per-session registry and independent frame leases; add locations through the shared placement type and the same renderer, not location-specific app implementations. Native app contributions use isolated HTML with the official MCP Apps AppBridge (no MCP client), an opaque-origin transport that does not log guest payloads, the minimal supported view-to-host message subset and explicitly contributed local handlers, never executable code in the main renderer or arbitrary guest access to Pi tools. Keep this independent of the experimental MCP transport; reuse the sandbox for both sources when feasible. Design systems reuse existing distribution CSS and validated session-scoped standard MCP Apps style tokens; project effective values through AppBridge, not custom styling protocols. Runtime themes cannot inject CSS rules, change user appearance, load external fonts or weaken isolation. Use the small shared token-driven HTML control baseline for opt-in guests and desktop-owned controls/scrollbars; do not override stock assistant-ui component source or force styles into arbitrary guest documents. Native extension reload must use a supported Pi/assistant-ui lifecycle and preserve project trust; no custom loader or automatic execution of newly written code.

## Security

- Main process alone imports Pi Node APIs. Renderer imports only the browser-safe assistant-ui entry point; preload exposes named methods only. Keep `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, restrictive CSP, sender/frame checks, denied arbitrary navigation and permissions.
- Validate all IPC inputs. The upstream supervisor can look up session IDs across workspaces. Authorize every ID against the selected canonical workspace and check the returned metadata; do not weaken this boundary. Do not equate it with an OS filesystem sandbox.
- Use Pi's native ProjectTrustStore and global defaultProjectTrust policy before opening SDK sessions. A native, deny-by-default trust dialog handles unknown folders with protected project resources. Never treat workspace selection as permission to execute project extensions; do not add a separate trust store. Project trust is not a filesystem sandbox.
- Pi's extension UI requests are explicit approvals/questions; do not claim all native tool execution is universally approval-gated.
- Never expose auth material or real user session data through renderer, screenshots, logs or test artifacts. Use existing Pi auth; no desktop key store.
- Keep main ESM and preload sandbox-compatible CommonJS. Never top-level-await Electron's ready event; it deadlocks startup. Do not automatically disable Chromium's sandbox in developer or installed launchers; only the isolated CI/test launch may opt out. Build with the Node version in `.nvmrc`; preserve the package engine floor and exact Pi lockstep pins.

## Quality gates

- Run `make assistant-ui-drift-check` (offline) and `make assistant-ui-upstream-check` (released upstream comparison). Both are CI gates; see `docs/assistant-ui-upgrades.md`. Never regenerate the baseline from edited local files.

- `npm ci` is the lockfile-drift guard; use generated npm lockfiles, never bypass it. Keep the existing Pi dependency security verification and audit overrides. `make audit` must pass; report actual production vulnerability count.
- Run `npm run check`, `make test`, `npm run probe`, and `npm run pack`. Keep duration thresholds, coverage ratchet, mutation testing, lockstep checks and release targets; don't lower them to make a PR green. Exclude only verbatim third-party code from handwritten-code metrics.
- Tests must derive expected values independently and assert real behavior; prefer the real Pi SDK and real packaged Electron over mocks. A provider fixture is allowed for deterministic network-boundary testing. Replace tests only when their obsolete implementation is removed, preserving relevant behavioral/security assertions. Do not suppress errors, weaken assertions or add flaky sleeps to pass CI.
- `make lint` additionally runs oxlint, the coverage ratchet and duration-budget report. Do not change the baseline downward.
- Use isolated project-local worktrees when parallelizing. Do not kill unrelated processes; identify and clean up only your own process groups.
- Do not merge a broken PR, publish a release or change main until the required checks pass.

## Packaged visual and behavioral verification

The permanent `packaged-ui-smoke` job runs on PRs and main pushes. It launches the actual unpacked Linux build under Xvfb with a disposable HOME, XDG dirs, Pi agent dir, workspace and Electron profile. The CI-only `--no-sandbox` launch flag is not an app setting. Verify the clean UI and real IPC, then a saved-session reopen and negative cross-workspace requests; capture actual screenshots (`startup.png` and `resumed.png`). Inspect screenshots after every meaningful UI change. CDP assertions and screenshots are separate forms of evidence.

Use the Playwright suites for packaged behavior; `scripts/cdp-drive.mts` is retained for the independent CDP smoke and explicit local diagnostics. A green fixture or startup smoke is not evidence of live provider authentication. Use real credentials only on an explicitly authorized local profile; never transfer keys into CI. See the historical lessons in `docs/lessons/` for packaging pitfalls; old component names in those notes are historical, not architecture guidance.

When reporting a reset, state removed and added handwritten application LOC separately from unmodified upstream UI, test/tooling LOC, and unverified MVP criteria.

Run `npm run test:e2e` against the packaged Linux app (under Xvfb in CI). Keep deterministic Playwright acceptance mandatory alongside CDP; the separate live Kilo workflow is not a required check. No real account keys, personal profiles or paid fallback in E2E. See `docs/packaged-e2e.md`.

## Lessons Learned

- 2026-12-12: Pitfall: A symlinked `node_modules` in a `.worktrees/` checkout makes electron-builder omit dependencies, breaking the packaged app. Prevention: for `npm run pack`/packaged E2E in a worktree, use a hard-linked copy (`cp -al ../../node_modules .`), then restore the symlink.
- 2026-12-19: Pitfall: A review-derived plan named renderer files and a rework that the branch had already consolidated, so a spike tested an unneeded path. Prevention: verify every plan claim against the actual branch diff before scoping steps.
