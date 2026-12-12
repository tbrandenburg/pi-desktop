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

## Experimental MCP Apps

`npm run test:e2e:mcp-apps` (after `npm run pack`, under Xvfb) runs a separate packaged scenario against a deterministic MCP stdio server with an app, using the same provider fixture. It checks flag-off behavior, inline rendering, an interaction that calls an app-visible tool, a negative probe from inside the guest frame, rejected unauthorized/cross-thread/cross-workspace bridge calls, the stock-card fallback, model-context privacy and teardown. See [MCP Apps experiment](mcp-apps-experiment.md).
