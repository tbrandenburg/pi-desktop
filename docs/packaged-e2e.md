# Packaged acceptance testing

The same Linux unpacked production executable is used by both Playwright lanes. Neither modifies application code. The two independent CDP smoke stages share one Node WebSocket client. Playwright remains independent. The required `packaged-ui-smoke` job retains its original clean-profile CDP checks, then runs the deterministic Playwright acceptance. The test-only HTTP server listens on an ephemeral loopback port and emulates only the provider protocol; Pi loads a normal `models.json` and synthetic `auth.json`, performs the real SDK HTTP/SSE streaming, dispatches the fixture extension's tool, and persists the session.

Run locally on Linux after `npm ci` and `npm run pack`:

```sh
xvfb-run -a npm run test:e2e
xvfb-run -a npm run test:e2e -- --kilo
```

The live workflow runs manually, weekly, and on PRs touching the E2E integration. It is not a required check: public provider availability and rate limits are external. Kilo uses only the explicitly named `kilo-auto/free` model through its OpenAI-compatible gateway, with the anonymous sentinel; no paid fallback and no account secret. The live test may expose provider/SDK compatibility defects; an anonymous pass does not prove interactive login, OAuth or actual account credentials. Kilo's free router may log prompts, so use synthetic data only. See [Kilo authentication](https://kilo.ai/docs/gateway/authentication) and [models](https://kilo.ai/docs/gateway/models-and-providers).

Each run uses its own temporary HOME, Pi agent directory, workspaces, and Electron user data. Provider tokens are not inherited. Only synthetic screenshots and build metadata are uploaded, never profile files, auth material, or raw request bodies. The runner's launch disables Chromium's OS sandbox as in the existing Xvfb smoke; production settings remain unchanged.

The deterministic test checks:
- Model selection and a stored synthetic credential reaching the actual provider HTTP boundary.
- A visible partial stream before releasing the final chunk, rendered Markdown, follow-up context, tool confirmation allow/deny and provider-observed results.
- Cancellation closes the active provider connection.
- An actual process restart followed by reopening and continuing a generated conversation, and a second workspace rejecting its ID.

The live test checks model selection, real anonymous inference and a new turn after restarting; it does not depend on a model choosing a particular tool or being slow enough to cancel. Native OS directory-dialog interaction and real account login remain manual checks. Screenshots are evidence, not a substitute for assertions. No release or merge follows automatically from passing these tests.

## Extension-registered provider

The deterministic packaged suite also installs a synthetic provider in the disposable global Pi extension directory. Its model and credential are absent from `models.json` and `auth.json`. The suite records whether the adapter's uninitialized catalog exposes it, then opens the stock picker, selects the extension model before any user message, and verifies the first actual request uses the extension-only model and credential. It also checks model switching in a live conversation. The raw uninitialized catalog observation is diagnostic; the user-facing picker is required to work. No production provider or account is contacted.

### Native app contributions

Run `npm run test:e2e:native-apps` after packing (under Xvfb in CI). The script checks the packaged ASAR for test fixtures, then copies `scripts/e2e/native-app-fixture.ts` into a temporary Pi profile **after** packaging. It uses the real Pi extension loader and packaged Electron, a deterministic network-boundary provider, and synthetic dashboard data. It verifies the sandbox, local JSON-RPC handler, denied and cross-thread calls, collapse, thread switch, reload, removal and deletion. Full-window screenshots are saved to `e2e-artifacts/native-app/` and uploaded with the existing Playwright artifact, including on failure. CI also emits the interaction PNG in numbered base64 chunks for API inspection. No fixture or test app is included by the electron-builder file allowlist; no production profile is touched.

CI also runs `npm run test:e2e:native-apps -- --sdk` after packing. It uses the same fixture HTML and backend, but replaces the raw wire guest script with a Vite-bundled official MCP Apps SDK `App`. The temporary extension is generated outside the deliverable. The complete unchanged lifecycle/negative assertions run against both clients; SDK screenshots go to `e2e-artifacts/native-app-sdk/`. The official SDK client is bundled for testing only; the SDK host bridge is a production library dependency.

Both native app lanes also assert the renderer is a separately packaged lazy chunk, absent from the clean desktop's resource requests and loaded on demand. A controlled native handler remains pending while the actual guest attempts self-reload; its revoked lease must reject the late result at the trusted IPC boundary. The fixture completes that handler through an existing extension action. The test verifies remount recovery and captures `06-guest-navigation-recovered.png`. The parent frame CSP and guest navigation checks are independent of each other.

## Experimental MCP Apps

`npm run test:e2e:mcp-apps` (after `npm run pack`, under Xvfb) runs a separate packaged scenario against a deterministic MCP stdio server with an app, using the same provider fixture. It checks flag-off behavior, inline rendering, an interaction that calls an app-visible tool, a negative probe from inside the guest frame, rejected unauthorized/cross-thread/cross-workspace bridge calls, the stock-card fallback, model-context privacy and teardown. See [MCP Apps experiment](mcp-apps-experiment.md).

### Native + MCP app coexistence

`npm run test:e2e:coexistence` (after `npm run pack`, under Xvfb in CI, flag on) installs the native fixture extension and the fixture MCP server into a disposable profile after packaging (the ASAR is checked for fixtures) and drives one live session containing a native sidebar app and an inline MCP app. It asserts that the lazy renderer chunks are referenced only through dynamic imports (packaged build-output analysis of `index.html` and the entry chunk) and are neither requested nor present as script/preload elements on a clean desktop, at startup and after a reload (the runtime request log attaches as early as Playwright allows), that app tool calls require the exact live MCP frame lease (two MCP apps in one thread: a frame cannot act under the other's tool call id, releasing one lease leaves the sibling working, a native lease never authorizes MCP calls), that leases of both kinds survive each other's interactions and releases, that neither can call the other's handlers or tools (in the guest and over IPC), that streaming does not remount either frame, that a second thread inherits no state, that both recover after a renderer reload and that thread deletion releases both. Screenshots are written to `e2e-artifacts/coexistence/` and uploaded with the existing Playwright artifact.
Both native app lanes also mount six independent disposable apps across all five existing widget locations (two in the left sidebar). They exercise every location, move an app by re-emitting its ID, verify sibling leases survive a move and right-sidebar collapse, switch threads, reload, remove the extra apps and check that their surfaces disappear. Screenshots: `07-all-surfaces.png`, `08-surfaces-reloaded.png`, `09-surfaces-removed.png`. The original single-app acceptance assertions remain in place.

Both native app lanes additionally verify the effective stylesheet tokens at handshake on all six simultaneous apps, a contributed light/dark palette, live Electron appearance changes, partial replacement and reset without changing leases or guest state, session isolation and renderer reload recovery. The existing branded distribution job runs the same official-SDK lane against its branded package (`--sdk --branding`) to verify actual branded defaults and their restoration. Theme screenshots: `10-theme-dark.png`, `11-theme-warm-light.png`, `12-theme-reset.png`. No test palette is bundled in the product.

The native app lanes also exercise a disposable control gallery that reads the actual packaged `design/controls.css` through a native Pi extension (including the branded package lane). Verify the resource equals source, existing non-opt-in guests retain their CSS, native and guest scrollbar styles/radii/control heights agree, keyboard focus is visible, invalid/disabled controls are styled, overflow scrolls, and real input/select/checkbox/radio edits and native handler results survive a light/dark switch without changing the lease. Evidence: `13-controls-dark.png`, `14-controls-light.png`. No gallery is shipped.
