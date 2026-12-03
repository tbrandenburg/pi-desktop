# Pi Desktop

A standalone Electron desktop host for [Pi](https://github.com/earendil-works/pi) and [assistant-ui](https://github.com/assistant-ui/assistant-ui).

Pi Desktop integrates upstream software rather than implementing a second agent, chat runtime or provider catalog.

## Use

- Install the packaged application from [Releases](https://github.com/tbrandenburg/pi-desktop/releases).
- Choose a workspace in the native directory picker, or launch `pi-desktop /path/to/workspace`.
- Configure model credentials and defaults using Pi's normal CLI/configuration (including existing Pi auth and models files). The desktop does not keep a separate API-key store.
- Start a conversation or select an existing Pi session from the sidebar. Use File → Open Workspace to switch workspaces (active runs are stopped).
- Choose a model in the composer, send a message, or use the stop button to cancel. Pi extension questions are handled through the assistant-ui tool approval UI or a small free-standing host question surface.

Pi's session files remain the durable conversation store. The desktop does not migrate old desktop-only API-key settings. The current upstream adapter's archive state is process-local; persistent archiving is not part of this MVP. Pi tools execute with the application's OS permissions; workspace scoping is session authorization, not a filesystem sandbox or a universal tool approval policy.

## Architecture

```text
Electron renderer (upstream assistant-ui + usePiRuntime)
     │ typed, validated contextBridge / IPC
Electron main (workspace authorization + createPiNodeClient)
     │
Pi SDK (auth, models, extensions, tools, sessions)
```

No local HTTP server, browser fallback, custom event projection, renderer chat store, or desktop credential manager. No Next.js, Bun, Assistant Cloud or multi-agent layer.

The published assistant-ui/Pi versions are pinned in `package.json`; registry components under `src/renderer/upstream` are verbatim from the matching upstream commit, documented in `docs/assistant-ui-source.json` with their MIT license. Keep host-specific wiring outside those files. The offline copied-source and released-upstream CI checks are documented in [assistant-ui upgrades](docs/assistant-ui-upgrades.md). This is the same integration pattern used by [Agentilogue](https://github.com/tbrandenburg/agentilogue), without importing its application.

The standalone `extensions/*` packages remain separately usable Pi extensions, not bundled or enabled automatically by Pi Desktop. Their provider-specific credential and fallback behavior is not part of the desktop backend. Install and configure them using Pi itself.

Extension-registered providers use Pi's per-session runtime. Opening the model picker in a new conversation initializes that session through assistant-ui, so extension-only models can be selected before the first message. This may create an empty thread in the sidebar. Pi Desktop does not duplicate model discovery or share a mutable runtime across workspaces. Reopening a cold session still depends on the upstream adapter's cold-thread model catalog behavior; see [#312](https://github.com/tbrandenburg/pi-desktop/issues/312).

## Development

Use the Node version from `.nvmrc` and npm.

```sh
npm ci
npm run check
make audit
make test
npm run probe
npm run pack
make run
```

`make run` builds and launches the real Electron app (no dev HTTP server). `make dist-linux`, `make dist-mac` and `make dist-win` retain the existing packaging targets. See `AGENTS.md` for safety and validation rules.

## Verification

The CI pipeline keeps the production dependency audit, typecheck, test-duration guard and independent real packaged Linux UI smoke. The SDK probe uses real Pi + adapter with a deterministic provider fixture (not real credentials); the packaged CDP smoke uses an isolated profile, verifies startup, persisted session rendering, IPC authorization, and no exposed Node globals, and captures screenshots. The required Playwright suite adds end-to-end fixture streaming, tool approvals, cancellation and restart. A separate live Kilo free-model lane exercises anonymous inference. See [packaged E2E](docs/packaged-e2e.md). Run `make pack` followed by `make e2e-packaged` or `make e2e-kilo` on Linux. For real account authentication, use a dedicated local Pi test profile and the normal packaged app; do not copy credentials into CI.

## License

MIT. Copied upstream components retain their upstream license.
