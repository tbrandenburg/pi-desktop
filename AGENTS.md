# Agent Guidelines

For more details check docs/INITIAL.md.

## Make targets

The Makefile is the source of truth (`make help` always reflects it exactly).

- `make install`: install dependencies.
- `make run`: start dev mode.
- `make run-web`: start dev mode with the opt-in local web bridge (issue
  #228) instead of an Electron window — open the printed Vite dev server
  URL in a plain browser tab to talk to the real backend (real models,
  chat streaming, sessions). Equivalent to `npm run dev:web`.
- `make stop`: stop dev/electron processes started by `make run`.
- `make test`: run unit tests.
- `make lint` / `make check`: type-check renderer and main; do not auto-fix.
- `make build`: build renderer and main for production.
- `make pack`: build and package the app directory without an installer.
- `make dist`: package installers for the host platform.
- `make dist-linux`: package the Linux AppImage.
- `make dist-win`: package Windows NSIS and portable installers; cross-building
  from Linux requires `wine`/`mono`.
- `make clean`: remove build artifacts and `node_modules`.
- `make run-bundled`: run the newest built artifact for the host platform.
- `make run-linux` / `make run-win`: run a specific built Linux/Windows artifact.
- `make install-app` / `make uninstall-app`: install/remove the Linux AppImage
  command and desktop entry; run `make dist-linux` first.
- `make version-patch`, `version-minor`, `version-major`: check and test, bump,
  commit, and tag a release; do not push.
- `make release`: push the release commit and tag.
- `make publish`: create the GitHub release for the current tag.
- `make release-patch`, `release-minor`, `release-major`: bump, push, and publish.

## Architecture rules

1. Keep the Electron + React + Vite + pi-ai architecture.
2. Do not introduce Tauri, Rust, Next.js, or a separate server process.
3. Keep Pi imports inside `src/main/agent` and `src/main/model`.
4. Keep Node and Pi APIs out of the renderer; use the typed preload bridge.
5. Never retain API keys in renderer state after saving; round-trip settings via main.
6. Target Linux AppImage work locally. Windows installer packaging is out of scope;
   macOS artifacts are CI-built unsigned universal dmg/zip files.
7. Do not start pi-agent-core/tool integration before direct pi-ai streaming chat
   works end-to-end in dev mode.
8. Update `STATUS.md` with completed milestones and blockers.
9. Test the production package, not only dev mode, before declaring packaging done.
10. Chat sessions intentionally run the full pi-coding-agent built-in tool set
    without per-call approval UI; issue #133 tracks a future approval UI.

## Copy-the-sibling recipes

### Adding an IPC channel

Touch these three files in order, following `sessions:list`:

1. `src/shared/events.ts`: add the `DesktopLLMApi` method and types.
2. `src/preload/index.ts`: add the matching `ipcRenderer.invoke` binding.
3. `src/main/ipc.ts`: add the matching `ipcMain.handle` implementation.

Also update `src/renderer/lib/fake-desktop-api.ts`. Name channels
`<domain>:<verb>`, such as `sessions:list`, `chat:start`, or `model:list`.

### Adding a renderer component

Add one flat named-export component under `src/renderer/components/`, following
`Sidebar.tsx`. Use the shared `src/renderer/styles.css`; do not add a component
stylesheet or a per-component test. Use the browser fake bridge for renderer UI tests.

## Node toolchain

- Pin build/CI/dev Node 24 in `.nvmrc`; CI consumes that file. Keep
  `package.json`'s real floor (`>=22.19.0`) and `.npmrc`'s `engine-strict=true`.
- Treat Electron's bundled Node as independent from build/CI Node. Do not repin
  CI to Electron's major; bumping Electron is a separate compatibility task.
- Use `npm ci` as the lockfile-drift guard. Do not add an
  `npm install --package-lock-only` diff guard.

## Testing rules

1. Derive expected values independently; never call the logic under test as an oracle.
2. Put at least two behavioral assertions in each test.
3. Do not mock unless the mock itself is under test; prefer real integrations.
4. Clean up timers, listeners, subscriptions, and open handles in `afterEach`.

## Operational rules

- Persist sessions on completed/error/stop, not every keystroke.
- Restore both conversation messages and the model used by that session.
- Use the existing store and IPC patterns before adding abstractions.
- Validate the actual UI entry point for backend plumbing; wired code with no UI path
  is incomplete.
- Use the Vite browser harness and fake preload bridge for renderer journeys. Re-run
  session recovery, model selection, and multi-turn chat checks after related UI changes.
- Check that a dev port is free, inspect its PID/cwd/cmdline, and never kill an
  unrelated process.
- Use CDP for packaged-app interaction; never use OS-level input injection.
- Launch packaged Electron detached with a unique `--user-data-dir`, remote debug
  port, `--no-sandbox`, and `--disable-gpu` under headless X11.
- Before relaunching, inspect the intended debug-port owner, cwd, and command line;
  AppImage survivor processes may not contain the AppImage filename in their cmdline.
- Before building a container/VM to work around a missing display or sandbox
  permission, run `echo $DISPLAY && xdpyinfo >/dev/null` and check for an
  existing fallback in this repo first (`scripts/run-with-sandbox-check.sh`
  already auto-wraps with `xvfb-run` when `DISPLAY` is unset and auto-sets
  `ELECTRON_DISABLE_SANDBOX=1` when `chrome-sandbox` isn't root-owned/4755).
  Container isolation is for testing install/packaging cleanliness, not for
  working around a missing display or missing root. If isolation is still
  genuinely required, never RW-mount the real repo or reuse live
  `.pi/agent`/OAuth state into the container; use scoped, single-use
  credentials and `docker rm -f` the container immediately after.
- Give slow providers 15-45 seconds and distinguish rate-limit errors from hangs.
- Trust a chat only after a fresh conversation produces an actual assistant reply.
- Never sleep to wait for an observable condition. Poll the condition with a bounded
  timeout and fail with diagnostic context when it does not occur. See
  [timing lesson](docs/lessons/2026-08-11-agents-operational-lessons.md).
- After a configuration/resource failure, audit every guard and construction call
  that consumes the configuration before relaunching. Verify each call site, not
  only the helper and its tests. See
  [configuration lesson](docs/lessons/2026-08-11-agents-operational-lessons.md).
- Batch independent read-only reconnaissance (file searches, status, and reads) in
  parallel before editing. See
  [workflow lesson](docs/lessons/2026-08-11-agents-operational-lessons.md).
- After green subagent validation, limit coordinator duplicate validation to the
  exact CI gates and acceptance paths that add independent evidence. See
  [coordination lesson](docs/lessons/2026-08-11-agents-operational-lessons.md).
- When a subagent test needs an artificial workaround, investigate whether it hides
  the production bug instead of accepting the green result.
- When configs/registries are built at multiple call sites, compare their inputs and
  exercise the real production call shape.
- Verify every issue acceptance criterion against actual call sites and runtime
  behavior; passing unit tests alone is insufficient.
- For packaged-vs-dev resource checks, make candidate paths distinguishable with a
  negative control.
- For dynamic imports in compiled main code, inspect compiled output and keep ESM
  loading injectable for tests. Exclude test fixtures from the package.
- Use fully-qualified `provider/modelId` identifiers where models cross provider
  boundaries; never resolve ambiguous bare IDs.
- Treat a successful quality command as insufficient if its measured output is
  `Unknown`, `0/0`, empty, or otherwise vacuous.
- Run the exact CI commands as the final gate; do not substitute a similar npm script.
- For package changes, validate clean installs and `npm ci`; pin floating optional
  platform dependency ranges when lockfile resolution is nondeterministic.
- Do not package from a worktree with symlinked `node_modules`; treat unresolved
  `@undefined` dependency warnings as packaging failures.
- When splitting work, assign shared files to one owner, sequence hard type
  dependencies, and remove worktrees before repo-wide coverage scans.
- Use `Closes #N`/`Fixes #N`/`Resolves #N` directly in PR bodies and verify issue state
  after merge. Quote backtick-containing GitHub bodies safely and re-fetch them.
- Check `git status`/`git log` after interrupted work, and compare branches with
  read-only `git diff`; never use a repo-wide `git checkout <branch> -- .`.
- 2026-08-11: A lockstep dependency bump (`npm ci` + `npm run check` green) is not
  proof of compatibility if the two updated packages disagree on a shared on-disk
  format they both claim to support (here: `pi-coding-agent@0.84.1` writes session
  JSONL v3, `pi-agent-core@0.84.1` requires v4). When two coupled packages share an
  on-disk format, read each package's own compiled constants/source (not just its
  changelog) to find the format version each one actually expects, and route every
  read through whichever library already owns writing that format; do not patch
  call sites to reconcile two libraries that disagree with each other.
- 2026-08-11: A duration/behavior breach in `make test` naming a file no branch
  touched is not automatically a regression, but is not automatically flake
  either — isolate the single file, then re-run the full suite once cleanly
  before concluding either way.
- 2026-08-11: When a merged test asserts an exact array/length against a real
  (non-mocked) production registry, verify what the production function
  actually, intentionally returns (e.g. a full catalog with per-entry
  `configured` flags, not a pre-filtered list) before assuming the assertion —
  not the code — is correct.
- 2026-08-11: After fixing a typecheck error found by `make lint`, re-run
  `git status --short` before considering the branch clean; a verified fix that
  was never `git add`/committed is invisible to the next validation pass and
  will resurface as a false regression later.
- 2026-08-11: A model's status glyph is not simply "configured y/n" — this
  app's Tier 1 credential-state glyphs (`○` missing, `◌` free/keyless, `◐`
  OAuth resolved, `⚿` OAuth session expired) mean different things; read
  `modelStatus()`'s own tests before interpreting a picker glyph as a bug.
- 2026-08-11: A real E2E failure against one specific provider/model (here,
  Anthropic-route models via OpenRouter rejecting a `cache_control` tool
  field) does not block a PR whose own changes are unrelated to that request
  path — isolate by trying a different model/provider first; if the
  alternate path succeeds end-to-end, file the specific failure as a separate
  follow-up instead of treating it as a regression in the change under review.
- 2026-08-22: `make run-web`/`npm run dev:web` still spawns a real (headless)
  Electron process via `app.whenReady()`, so it needs a working Chromium
  sandbox even though no window is created. If `chrome-sandbox` isn't
  root-owned/4755, set `ELECTRON_DISABLE_SANDBOX=1` on the env before the npm
  script rather than trying to pass `--no-sandbox`/`--disable-gpu` as CLI args
  after `electron .` — the app's own `cli-args` positional-arg parser swallows
  those as an (invalid) workspace-dir argument instead of Electron consuming
  them as switches.
- 2026-08-22: The model picker's `<select>` can have hundreds of options
  (all catalog models across every provider); the Playwright accessibility
  snapshot truncates long option lists, which can look like "no models
  available" even though keyless/OAuth options (`⚿ llm7/*`,
  `⚿ github-copilot/*`) are present and one is auto-selected. Verify with
  `page.evaluate(() => Array.from(document.querySelector('select').options).map(o => o.textContent))`
   before concluding a provider is missing from the picker.
- 2026-08-22: `make stop`'s old `pkill -f "vite"` (and similar bare patterns)
  matched and killed an unrelated Vite dev server from a different project on
  the same machine, not just this repo's own process. Fixed by scoping `make
  stop` to only kill PIDs whose `/proc/<pid>/cwd` resolves to this repo's
  directory. Never `pkill -f <generic-tool-name>`; always check a candidate
  PID's cwd/cmdline (or the owning port) belongs to *this* repo before
  killing it, per the existing "never kill an unrelated process" rule above.
- 2026-08-22: Fixed-port dev servers (the web-bridge's `PI_DESKTOP_WEB_BRIDGE_PORT`/`4756`)
  broke the moment the port was already taken, unlike Vite's own renderer
  dev server (`server.port` + no `strictPort`: auto-fall-back to the next
  free port, see https://vite.dev/config/server-options.html#server-strictport).
  Fixed by mirroring that same try-preferred-then-OS-assigned-free-port
  pattern everywhere a port is chosen: `startWebBridgeServer` now probes the
  requested port and falls back to `listen(0, ...)` (OS-assigned) on
  `EADDRINUSE` instead of crashing dev-mode startup, and `scripts/dev-web.ts`
  resolves the web-bridge port *once*, up front, and threads that single
  value through `PI_DESKTOP_WEB_BRIDGE_PORT`/`VITE_WEB_BRIDGE_URL` so the
  main process, the renderer's CSP `connect-src`, and the renderer's bridge
  client can never disagree on the port (previously hardcoded independently
  in three places). When adding a new dev-only network listener, prefer
  `listen(0)`/an OS-assigned port over a second hardcoded default, and if
  the port must be shared across independently-started processes, resolve
  it once in a single place before spawning them, not independently in each.
- 2026-08-22: `child_process.spawn(cmd, args, { shell: true })` on POSIX does
  *not* preserve `args` array element boundaries -- it space-joins the whole
  array into one command line, so an array element containing its own spaces
  (e.g. `"tsx scripts/run-electron-dev.ts"` meant as one `concurrently`
  sub-command) silently splits into multiple top-level arguments instead.
  Symptom looked unrelated to quoting: `/bin/sh: 1: scripts/run-electron-dev.ts:
  Permission denied` (the path was being executed directly as its own
  command). Never pass `{ shell: true }` to `child_process.spawn` when any
  `args` element itself contains spaces (e.g. a sub-command string meant to
  stay one token); invoke the binary directly without `shell: true` instead,
  so each array element is preserved as one literal argv token.

- 2026-08-22: A git worktree created under `.worktrees/` does not get its own
  `node_modules`; `npm run <script>` for `tsc`/`vitest`/`oxlint` still works
  because Node's module resolution walks up parent directories to the main
  repo's `node_modules`, giving a false impression that the worktree is fully
  usable. But scripts that spawn a binary by direct path (e.g.
  `scripts/dev-web.ts` spawning `node_modules/.bin/concurrently`) fail with
  `ENOENT` in the worktree since that binary literally isn't there. For
  subagent work in a worktree, run typecheck/lint/unit-test validation inside
  the worktree, but run any dev-server/E2E validation (`make run-web`, real
  browser checks) only after merging into a tree with a full `npm install`
  (e.g. the coordinator's main tree), not inside the worktree itself.
- 2026-08-23: A workspace package's tests passing locally is not proof they
  pass in CI when the tests shell out to a real external binary
  (`extensions/pi-multimedia/src/video.test.ts` calling real `ffmpeg` to
  generate synthetic fixtures) -- the local dev machine already had `ffmpeg`
  installed, masking that `ubuntu-latest` GitHub Actions runners do not ship
  it by default (`spawnSync ffmpeg ENOENT`). Before trusting a green local
  `make check`/`make test` as sufficient evidence for a PR that adds tests
  depending on a system binary, check whether that binary is installed by
  the CI workflow (`.github/workflows/*.yml`), not just present locally, and
  add an explicit install step if missing.
- 2026-08-23: For microphone/`getUserMedia` E2E checks in a non-interactive
  session (issue #245), the app's own CSP (`connect-src 'self'
  http://localhost:4756 ...`) blocks a page-side `fetch()` to any other local
  origin (e.g. a throwaway `python3 -m http.server` used to host a synthetic
  audio fixture), even though the fixture is only test scaffolding. Passing
  the fixture as an inline base64 string decoded client-side with
  `atob()`/`decodeAudioData` avoids the CSP entirely and is the more reliable
  pattern for injecting fake `getUserMedia` streams. Also,
  `playwright_browser_run_code_unsafe`'s `filename` script must be a bare
  `async (page) => { ... }` expression (no `module.exports =` wrapper, no
  trailing semicolon after the closing brace) and must live inside an
  allowed root (the repo itself or `.playwright-mcp/`), not `/tmp`.
- 2026-08-24: `make run-web`'s `PI_DESKTOP_WEB_BRIDGE_HEADLESS=1` never
  creates a visible `BrowserWindow` — the real UI is driven by Playwright
  hitting the printed Vite dev server URL (`http://localhost:517x`) in a
  plain browser tab, not by rendering Electron on screen. Reusing the
  current interactive session's already-set `DISPLAY` (e.g. `:0.0`) for this
  headless backend process is normal and safe, not "using the user's
  desktop" — do not reach for `xvfb-run`, installing `xvfb`, or manually
  juggling `DISPLAY`/`at` jobs (which strip `DISPLAY` from their env
  entirely, breaking the GPU/zygote process with "Missing X server") unless
  `DISPLAY` is genuinely unset. Check `echo $DISPLAY` first; if it is
  already set in the current shell, just background `make run-web` in that
  same shell (see next entry) and move on to Playwright.
- 2026-08-24: Backgrounding a long-lived dev command with a single
  `nohup cmd & disown` inside one bash tool call is unreliable in this
  environment — the tool call itself can still hang until its own timeout
  (observed: `make run-web` under `nohup ... & disown; sleep 2` blocked for
  the full 120s despite backgrounding). `setsid cmd < /dev/null > log 2>&1 &`
  (redirecting *all three* std streams, not just stdout/stderr) reliably
  detaches within a single tool call and returns immediately; poll the log
  file with separate follow-up bash calls instead of waiting inline. Reserve
  the `at`-based `detach` skill for surviving conversation end or restarting
  the agent's own process, not for an ordinary same-session background dev
  server — `at` jobs run with a stripped-down env (no `DISPLAY`, etc.) that
  can silently change behavior versus the interactive shell.
- 2026-08-24: `playwright_browser_run_code_unsafe` executes in a restricted
  VM context with neither `require` nor dynamic `import()` available (both
  throw), so it cannot read local fixture files directly via Node's `fs`
  despite running in the Playwright server process. For injecting a large
  fixture (e.g. a base64-encoded real audio sample for a fake
  `getUserMedia` E2E test) into the page, instead copy the fixture into the
  app's own dev-server-served static directory (e.g. `src/renderer/public/`
  for this repo's Vite config) and `fetch()` it same-origin from
  `page.evaluate` — same-origin static assets are already exempt from the
  app's CSP `connect-src`, and this avoids both the run-in-Node file-read
  restriction and the cross-origin CSP block noted in the entry above. Clean
  up the copied fixture file afterward so it doesn't leak into `git status`.

## Archived incident narratives

The detailed incident records that motivated these rules are archived here:

- [UI and packaged-app lessons](docs/lessons/2026-08-11-agents-ui-and-packaging.md)
- [Parallel-workflow and release lessons](docs/lessons/2026-08-11-agents-operational-lessons.md)

These archives retain historical evidence and reproduction details; this file is
the concise operational reference.

## CI visual smoke evidence

The `packaged-ui-smoke` job in `.github/workflows/ci.yml` runs on PRs and main pushes, independently of unit tests. It launches the unpacked Linux production app under Xvfb with a disposable HOME, Pi agent directory, workspace and Electron profile; it does not use a model key or live chat. `scripts/cdp-drive.ts smoke` verifies visible composer/new-chat controls, real version/workspace IPC, a clean session/profile and absence of Node globals, then captures `startup.png` (even on assertion failure when a window exists). Download the run's `packaged-ui-smoke-*` artifact for the screenshot, Electron log, smoke log and build identity. A green startup smoke is not a real-provider chat test or a pixel-perfect visual regression test. Keep the CDP/IPC assertions and screenshot useful when changing the UI; prefer updating semantic selectors over introducing another framework. Never include a real user profile or provider key in screenshots or artifacts.
