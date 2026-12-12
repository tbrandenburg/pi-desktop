# Experimental inline MCP Apps

Status: experimental, off by default, not for production releases. Tracks issue #352.

Enable with `PI_DESKTOP_EXPERIMENTAL_MCP_APPS=1` (exact value `1`). With the flag unset nothing below is active: no capability negotiation, no custom scheme, no IPC handlers, no preload `mcpApps` object, no renderer glue. The renderer CSP carries one inert `frame-src pi-mcp-app:` entry because a `<meta>` CSP is static.

## Design

No Pi, assistant-ui or react-pi dependency is patched. Everything uses public API of the pinned versions (Pi 1.7.0, `@assistant-ui/react` 0.15.38, `@assistant-ui/react-pi` 0.0.35).

| Concern | Mechanism |
| --- | --- |
| Capability negotiation | `createMcpExtension({ createTransport })` receives a wrapper around Pi's own transport. It adds `capabilities.extensions["io.modelcontextprotocol/ui"] = { mimeTypes: ["text/html;profile=mcp-app"] }` to `initialize`. Only when the flag is on. |
| `_meta.ui` and results | The wrapper observes `tools/list` and `tools/call` replies (Pi drops `_meta`). Data stays in main-process memory per Pi session. |
| Binding results to tool calls | A host extension factory (`tool_result` hook) matches the Pi `toolCallId` to the observed reply by server, tool and canonical arguments. |
| Resource reads and app tool calls | The wrapper sends requests with its own ids over the same, already authenticated Pi connection. Replies are intercepted and never reach Pi's client. No second connection manager, no credentials leave Pi. |
| Model visibility | Pi ignores `_meta.ui.visibility`. A `tool_call` hook blocks model/codemode calls to tools whose visibility lacks `model`. |
| Rendering | `ThreadComponents.ToolFallback` and `ToolGroup` overrides (host glue in `src/renderer/mcp-apps*.tsx`, upstream directory untouched). The stock `ToolFallback` is always rendered; the app appears above it only when available. Groups are kept open because collapsed groups unmount their children. |

The Pi default transport factory is not exported. `loadDefaultTransport` imports `dist/extensions/mcp/runtime.js` by file URL relative to the resolved package entry. This is fragile by design and fails closed: if it cannot load, the session uses the stock MCP extension and logs a warning.

## Why not `McpAppRenderer`

assistant-ui's `McpAppRenderer` renders through `safe-content-frame`, which loads a shim from `https://<hash>.scf.auiusercontent.com/...` and requires the embedding page origin to be `http(s)://` (the shim rejects other parent origins with "Invalid trusted origin"). pi-desktop loads the renderer from `file://` (origin `null`) and works offline, and `SandboxHost` is not exported from the package root. Using it would need an http(s) renderer origin plus network access to a third-party host, and would change the app's trust model. The host glue instead implements the minimal SEP-1865 host (`ui/initialize`, `ui/notifications/initialized`, `tools/call`, `ping`, `ui/notifications/size-changed`, tool-input and tool-result notifications). `getMcpAppFromToolPart`/`McpAppRenderer` should be adopted once upstream supports a non-network sandbox origin and react-pi projects `mcp.app` onto tool parts.

Rejected options: patching `@earendil-works/pi-coding-agent` or react-pi with `patch-package` (new postinstall, breaks the lockstep and `npm ci` guard intent), a parallel MCP client (second credential and connection path), vendoring the remote shim and intercepting `https` in Electron (changes renderer origin and `assertSender`).

## Security model

- Guest frame: `<iframe sandbox="allow-scripts">` (opaque origin, no same-origin, no popups, forms, modals, top navigation) with a document served by main from `pi-mcp-app://<random-token>/`. The response carries `Content-Security-Policy: default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; media-src data:; font-src data:; connect-src 'none'; frame-src 'none'; base-uri 'none'; object-src 'none'; form-action 'none'; sandbox allow-scripts`. Resource-declared CSP domains and permissions are ignored. The guest has no Node, preload or `window.pi`.
- Renderer CSP gains only `frame-src pi-mcp-app:`; guest self-navigation to other origins is a CSP violation. Window-open, navigation and permission denial are unchanged.
- Bridge: four named preload methods (`describe`, `loadResource`, `callTool`, `release`) over `pi:mcpApps:*` channels. Each handler runs `assertSender`, strict zod validation and `owned(threadId)` before anything else. The server is derived from the tool call, never taken from the request. Only the `ui://` URI announced by that tool, with MIME `text/html;profile=mcp-app`, can be read. Only tools whose `_meta.ui.visibility` includes `app` can be called. `_meta` is stripped from results sent to the guest; structured content reaches only the guest through the host.
- Teardown: frame unmount releases its token; leaving a thread, deleting a thread, Pi `session_shutdown`, renderer reload or crash, and app quit clear main-side state.
- Model context: `_meta`, `structuredContent` and `ui://` data never enter model requests; the packaged E2E asserts this on the provider request body.

## Known limits

- **Guest-initiated app tool calls bypass Pi's `tool_call` permission hooks.** They are mediated only by the host rules (same server, `app` visibility, announced `ui://` URI). This must be addressed upstream before any production use.
- Teardown semantics: a renderer reload or crash drops only frames; a session's links and calls are released only on Pi `session_shutdown`, thread deletion or app quit.

- Apps render for live turns in the running session. Reopened sessions show the stock tool card (captured results are in memory).
- Pi permission and `tool_call` hooks apply to model-initiated calls. App-initiated calls are mediated by the host rules above and do not pass through Pi's tool pipeline; Pi's server `hidden` exposure setting is not consulted for them.
- Visibility blocking matches the sanitized `mcp__<server>__<tool>` name; collision-hashed names are not matched.
- No fullscreen/pip, `ui/message`, `ui/update-model-context`, `ui/open-link` or `resources/read` for guests.

## Upstream requirement before production

Pi must expose MCP `_meta` and a host-visible connection/capability option, and honor `_meta.ui.visibility`; react-pi must project `mcp.app` onto tool-call parts; assistant-ui needs a sandbox host usable from non-http origins. Until then this stays an opt-in experiment.

## Tests

Unit tests co-located under `src/main/mcp-apps`, `src/renderer/mcp-apps-guest.test.ts`, `src/preload/index.test.mts`. Packaged E2E: `npm run test:e2e:mcp-apps` (after `npm run pack`; same Xvfb requirements as [packaged E2E](packaged-e2e.md)). It covers flag-off behavior, inline render, interaction, negative guest probe, unauthorized and cross-thread/cross-workspace bridge calls, fallback on a failing app, and teardown on thread switch and deletion.
