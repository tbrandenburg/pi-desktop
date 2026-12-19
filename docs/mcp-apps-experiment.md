# Experimental inline MCP Apps

Status: experimental, off by default, not for production releases. Tracks issue #352.

Enable with `PI_DESKTOP_EXPERIMENTAL_MCP_APPS=1` (exact value `1`). Guest-initiated tool calls (`host.callTool`) are **disabled by default**, even with the flag on. They need a second explicit opt-in, `PI_DESKTOP_EXPERIMENTAL_MCP_APP_TOOL_CALLS=1` (exact value `1`, ignored without the first flag), because they bypass Pi's `tool_call` hooks, permission extensions and approvals (see Known limits). The startup security notice then states that bypass (and a warning is logged on every launch, even when the notice was dismissed). With the opt-in off the app still renders and receives its tool input and result; `callTool` fails with `Tool not available` and nothing is sent to the server. All sections below describing app tool calls apply only with the opt-in on.

With the flag unset nothing below is active: no capability negotiation, no MCP IPC handlers, no preload `mcpApps` object, no renderer glue. The renderer CSP carries the shared `frame-src pi-desktop-app:` entry, which native apps also need.

## Design

No Pi, assistant-ui or react-pi dependency is patched. Everything uses public API of the pinned versions (Pi 1.10.0, `@assistant-ui/react` 0.15.43, `@assistant-ui/react-pi` 0.0.38).

| Concern | Mechanism |
| --- | --- |
| Capability negotiation | `createMcpExtension({ createTransport })` receives a wrapper around Pi's own transport. It adds `capabilities.extensions["io.modelcontextprotocol/ui"] = { mimeTypes: ["text/html;profile=mcp-app"] }` to `initialize`. Only when the flag is on. |
| `_meta.ui` and results | The wrapper observes `tools/list` and `tools/call` replies (Pi drops `_meta`). Data stays in main-process memory per Pi session. |
| Binding results to tool calls | A host extension factory (`tool_result` hook) matches the Pi `toolCallId` to the observed reply by server, tool and canonical arguments. Pi's `toolCallId` never reaches the MCP wire, so this is the only join key. Exactly one finished candidate binds; none or several (identical concurrent calls) **fail closed**: no app, the stock card stays. |
| Resource reads and app tool calls | The wrapper sends requests with its own ids over the same, already authenticated Pi connection. Replies are intercepted and never reach Pi's client. No second connection manager, no credentials leave Pi. |
| Model visibility | Pi ignores `_meta.ui.visibility`. The transport wrapper answers any Pi-originated `tools/call` (model, codemode, nested) for a tool whose visibility lacks `model` with a JSON-RPC error and never forwards it. Enforcement is by MCP tool name, so Pi's sanitized and collision-hashed tool names are irrelevant. |
| Pi exposure | App calls and app binding fail closed for tools Pi hides: server `enabled: false`, `exposure: hidden`, or a matching `toolExposure` entry (exact, then `*` patterns, as Pi resolves them). |
| Rendering | `ThreadComponents.ToolFallback` and `ToolGroup` overrides (host glue in `src/renderer/mcp-apps*.tsx`, upstream directory untouched). The stock `ToolFallback` is always rendered; the app appears above it only when available. Groups are kept open because collapsed groups unmount their children. |

The Pi default transport factory is not exported. `loadDefaultTransport` imports `dist/extensions/mcp/runtime.js` by file URL relative to the resolved package entry. This is fragile by design and fails closed: if it cannot load, the session uses the stock MCP extension and logs a warning.

## Shared infrastructure with native apps

Three independent mechanisms exist: Live UI, native Pi extension apps (sidebar, local handlers, [extensions](extensions.md)) and these experimental inline MCP Apps. The last two share only rendering, sandbox and protocol code; authorization and resource acquisition stay separate.

| Shared (one implementation) | Distinct per mechanism |
| --- | --- |
| Official `AppBridge` host (pinned `@modelcontextprotocol/ext-apps`, no second MCP SDK or hand-written host) in `src/renderer/app-guest.ts` | Resource source: extension-contributed HTML vs. `ui://` resource read over Pi's MCP connection |
| Source/origin-checked, bounded, nonlogging opaque-origin frame transport and sanitized guest errors (`app-frame-transport.ts`) | Authorization: explicit local handlers + one mounted lease vs. server/visibility/exposure rules per tool call |
| `GuestFrame` component (sandboxed iframe, listen-before-load, lifecycle), lazy-loaded with the AppBridge chunk | Lifecycle keys: sidebar version vs. thread + tool call |
| `createFrames()` document store, CSP and the `pi-desktop-app` scheme, one `protocol.handle` and one navigation guard | IPC surface: `pi:openNativeApp`... vs. flag-gated `pi:mcpApps:*` |

Two separate `createFrames()` instances back the one scheme. A token minted by one is unknown to the other, `release` and `revoke` only touch their own store, and native calls require the exact mounted lease while MCP calls resolve through `threadId` + `toolCallId`; an MCP frame can therefore never reach a native handler and vice versa (unit tests plus `npm run test:e2e:coexistence`). A guest that navigates itself now loses its lease in both mechanisms.

Consolidation removed: the hand-written SEP-1865 host, the separate `pi-mcp-app` scheme and its privileged registration, a duplicate frame store and CSP, and the duplicate renderer CSP entry.

## Why not upstream `McpAppView` / `McpAppRenderer`

Evaluated on `@assistant-ui/react` 0.15.43 and rejected for the packaged `file://` sandbox; see [the spike](mcp-app-view-spike.md) for the method and evidence. `McpAppView` / `McpAppRenderer` render through `safe-content-frame`, which always loads a shim from `https://<hash>.<shimDomain>/...`, requires an `http(s)://` embedding origin (pi-desktop loads the renderer from `file://`, origin `null`, and works offline) and adds `allow-same-origin`. Running it would need a forked self-hosted shim, an `https:` protocol handler, a wider renderer CSP and a non-opaque guest origin, i.e. a weaker trust model. Both app kinds therefore keep the native `AppBridge` guest infrastructure with the desktop frame transport. Revisit when upstream supports a non-network, opaque-origin sandbox and react-pi projects `mcp.app`.

Rejected options: patching `@earendil-works/pi-coding-agent` or react-pi with `patch-package` (new postinstall, breaks the lockstep and `npm ci` guard intent), a parallel MCP client (second credential and connection path), vendoring the remote shim and intercepting `https` in Electron (changes renderer origin and `assertSender`).

## Security model

- Guest frame: `<iframe sandbox="allow-scripts">` (opaque origin, no same-origin, no popups, forms, modals, top navigation) with a document served by main from `pi-desktop-app://<random-token>/`. The response carries `Content-Security-Policy: default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; media-src data:; font-src data:; connect-src 'none'; frame-src 'none'; base-uri 'none'; object-src 'none'; form-action 'none'; sandbox allow-scripts`. Resource-declared CSP domains and permissions are ignored. The guest has no Node, preload or `window.pi`.
- Renderer CSP allows only `frame-src pi-desktop-app:`; a guest navigation is denied by the host and revokes its lease. Window-open, navigation and permission denial are unchanged.
- Bridge: four named preload methods (`describe`, `loadResource`, `callTool`, `release`) over `pi:mcpApps:*` channels. Each handler runs `assertSender`, strict zod validation and `owned(threadId)` before anything else. The server is derived from the tool call, never taken from the request. Only the `ui://` URI announced by that tool, with MIME `text/html;profile=mcp-app`, can be read. Only tools whose `_meta.ui.visibility` array explicitly lists `app` can be called. `_meta` is stripped from results sent to the guest; structured content reaches only the guest through the host.
- Teardown: frame unmount releases its token; leaving a thread, deleting a thread, Pi `session_shutdown`, renderer reload or crash, and app quit clear main-side state.
- Model context: `_meta`, `structuredContent` and `ui://` data never enter model requests; the packaged E2E asserts this on the provider request body.

## Known limits

- **Guest-initiated app tool calls bypass Pi's `tool_call` hooks, permission extensions and approvals**, so they are off unless the second opt-in is set. The host rules below (same server, `app` visibility, announced `ui://` URI, Pi `hidden`/disabled fail-closed) are transport-level filtering, not Pi permission enforcement. Investigated on Pi 1.10.0 (public typings and runtime): `ExtensionRunner` and `ExtensionRunner.emitToolCall()` are exported, but the session's runner is created inside `@assistant-ui/react-pi`'s session setup and is not reachable from `configureSession`, extension factories or event contexts; a second runner would not share the session's handler state, UI context or approvals. `ExtensionToolContext.executeTool()` exists only inside a running tool's `execute()` and needs a parent tool call id. Hooks also match Pi tool names, which app-only tools do not have. There is therefore no supported way to route a guest call through the hooks, so the feature fails closed (option B).
- **Guest calls bypass Pi's hooks, narrowed to explicitly app-visible tools.** Only tools whose `_meta.ui.visibility` array lists `app` can be called by a guest; tools with absent (spec-default) or model-only visibility are refused. This is stricter than the specification default and fails closed. Remaining blast radius: every explicitly app-visible tool of the same non-hidden server, without Pi's hooks, permissions or approvals. That is why the feature is experimental and opt-in.
- Exposure (`hidden`, `enabled`) is read from the server config when the transport is created. The desktop blocks `/mcp`, and `mcp.json` is read at session start, so exposure cannot change in place; any change takes effect on a new session or reconnect.
- Tool lists are staged page by page and replace the live visibility map only after the last page arrives; a failed or partial refresh keeps the previous map. Batched JSON-RPC from Pi is rejected.
- Result binding fails closed (no app) for identical concurrent calls and for calls whose `tool_result` lacks `details.server`/`details.tool`. Unmatched results are discarded at `agent_end`, so a call that never produced a `tool_result` cannot make a later turn's identical call ambiguous; within one agent run the buffer is bounded (32).
- Message sizes are aligned: the guest-host argument cap (16 KiB native, 100 KB MCP, also enforced by the MCP IPC schema) is always below the transport cap (`max(64 KiB, cap + 1 KiB)`), and anything above the transport cap gets a `-32602 Invalid arguments` reply instead of being dropped. Guests see only fixed errors: `-32001 Tool not available`, `-32000 Request failed`, `-32602 Invalid arguments` (empty or over-long name, oversized arguments) and `-32601 Method not found`. Main-side logging is a fixed string plus the JSON-RPC error code, never server or HTTP error text.
- Teardown semantics: a renderer reload or crash drops only frames; a session's links and calls are released only on Pi `session_shutdown`, thread deletion or app quit. A load in flight across a reload, drop or shutdown is discarded (frame generation guard).
- Apps render for live turns in the running session. Reopened sessions show the stock tool card (captured results are in memory, at most 100 per session).
- Host-initiated requests are capped at 8 pending per server connection with a 30 s timeout; all are rejected when the connection closes. The per-frame guest concurrency cap (8) is separate, so two apps of one server can starve each other's requests; that fails closed ("Request failed").
- **Exact frame lease.** `loadResource` binds the frame URL token to its thread, tool call id and the live session object. `callTool` carries the frame URL; main requires the same live lease, thread, tool call id and session before the call and again after it completes. A call attributed to another app's tool call id, a revoked, released, navigated, reloaded or deleted frame, a replaced or shut-down session, all give the generic `Tool not available`; the late result is discarded. The server-side effect of an already running call cannot be cancelled. The renderer supplies the URL, so this authorizes by possession of a token that only main issued; it is not a defence against a compromised renderer.
- **Stateless protocol (`2026-07-28`) is unsupported and fails closed.** Pi then skips `initialize` and carries client capabilities in each request's `_meta`; the wrapper only edits `initialize`, so no apps capability is advertised and its own host requests carry no `_meta`. Servers that require it refuse them (`Request failed`, stock tool card stays); a lenient server would still serve them. Hidden-tool blocking on Pi-originated calls does not depend on the handshake and stays enforced (`pi-integration.test.mts`).
- Pi still declares `app`-only tools to the model when their exposure is `direct` or `deferred`; calls to them are blocked at the transport.
- No fullscreen/pip, `ui/message`, `ui/update-model-context`, `ui/open-link` or `resources/read` for guests.

## Review findings and evidence

| Finding | Severity | Status | Evidence |
| --- | --- | --- | --- |
| Renderer reload disposed live sessions | High | Fixed | `host.test.mts` "given a renderer reload ..."; E2E reload scenario |
| Guest calls skip Pi `tool_call` hooks / hidden exposure | Medium | Hidden/disabled fail closed; app tool calls off by default behind a second opt-in with a security-notice statement; hooks bypass documented, upstream blocker | `host.test.mts` "app tool calls not opted in"; E2E opt-in off; `session.test.mts` "hidden or disabled tool", `transport.test.mts` "Pi exposure config" |
| Result correlation could swap identical concurrent calls | Medium | Fail closed | `session.test.mts` "identical concurrent calls", "out-of-order completions", "stale unmatched results" |
| Unbounded own requests / stale pending | Medium | Capped, rejected on close | `transport.test.mts` "too many concurrent host requests" |
| Guest saw verbatim errors | Low | Fixed | `app-guest.test.ts`, `session.test.mts` "failing server" |
| Collision-hashed names not matched by visibility blocking | Low | Fixed by moving enforcement to the MCP wire | `transport.test.mts` "Pi-originated call to an app-only tool"; E2E `E2E_MCP_APP_HIDDEN` |
| Stale async load recreating frames after reload/drop | Low | Fixed | `host.test.mts` "load in flight ..." |
| Stale toolCallId / foreign thread | Low | Verified | `host.test.mts` "released or dropped thread", "another thread's tool call id" |
| Missing renderer-reload E2E | Low | Added | `scripts/e2e/mcp-apps.mjs` (reload section) |
| Failed later `tools/list` page left a partial visibility map | Medium | Fixed (staged swap) | `transport.test.mts` "second tools/list page fails", "complete paginated refresh" |
| Raw server error text in main logs | Medium | Fixed (fixed string + code) | `session.test.mts` "failing server" |
| JSON-RPC batch skipped the guard | Low | Rejected | `transport.test.mts` "JSON-RPC batch" |
| Guest calls spanned the whole server under default visibility | Medium | Narrowed: explicit `app` visibility required | `session.test.mts` "implicit-visibility tool"; E2E refuses `show` |
| Stale unmatched results made later identical calls ambiguous | Low | Fixed: cleared at `agent_end` | `session.test.mts` "unmatched finished result", `host.test.mts` "Pi extension" |
| `hiddenIn` could drift from Pi's exposure resolution | Low | Pinned: parity test against the pinned Pi's own `getMcpToolExposure` (fails on drift after a Pi bump) | `transport.test.mts` "Pi's own exposure resolution" |
| Coarse thread-level lease gate (any MCP frame of the thread authorized any tool call) | Medium | Fixed: exact lease (thread, tool call, session, still mounted) before and after the call | `host.test.mts` "two apps in one thread ...", "call in flight when the session is replaced ...", "reload when frames are cleared"; E2E coexistence (two MCP apps) |
| Transport cap (64 KiB) below the MCP argument cap (100 KB): silent hang | Medium | Fixed: cap derived from the handler cap; over-limit requests get a reply | `app-guest.test.ts` "transport cap leaves room ...", "argument payload at the MCP limit" |
| Late `tool_result` of a shut-down session re-registered it over its successor | Low | Fixed: closed sessions ignore events | `host.test.mts` "late shutdown of a replaced same-id session" |
| Late `session_shutdown`, global generation, stale loads | Medium/Low | Fixed earlier; kept covered | `host.test.mts` |
| Lease is authorized by a renderer-supplied URL token; no per-iframe sender identity in main | Low | Remaining: guest calls reach main through the parent page, so main cannot see the iframe; token possession is the proof | design |
| `describe`/`release` need only thread ownership, not a lease | Low | Remaining: they expose the resource URI and release a lease the caller already holds | design |
| Running tool calls cannot be cancelled when their lease dies | Low | Remaining: result is discarded, side effect stays | limits |
| Pi declares `direct` app-only tools to the model; apps for live turns only | Low | Remaining; need Pi/react-pi changes (see blockers) | limits |

## Temporary workarounds vs. supported infrastructure

Supported (shared with native apps): AppBridge, frame transport, scheme/CSP/lease store, lazy renderer chunk, preload/IPC validation. Temporary integration code that exists only because Pi or assistant-ui lack API: the transport wrapper (capability, `_meta` capture, visibility), argument-based result correlation, `loadDefaultTransport` (Pi file-path import), the `hiddenIn` mirror with its parity test, and the ToolFallback/ToolGroup overrides. Delete these as upstream gains the capabilities below.

## Pi 1.7.0 to 1.10.0 re-evaluation

Verified against the installed 1.10.0 packages (`node_modules/@earendil-works/pi-coding-agent/dist`, `pi-mcp/dist`). No workaround could be deleted: every integration point is unchanged for hosts.

| Need | Pi 1.7.0 | Pi 1.10.0 public API | Remaining workaround | Minimum upstream requirement |
| --- | --- | --- | --- | --- |
| Client capability | None | `pi-mcp` `McpClientOptions.capabilities` (new, incl. `extensions`); not reachable: `McpExtensionOptions` has no `capabilities` and `runtime.js` builds `new McpClient({...})` without it | Transport wrapper edits `initialize` | `capabilities` on `McpExtensionOptions` |
| `_meta` of tools/results | Dropped | Still dropped (`extensions/mcp/tools.js` strips `_meta`; `details` is `{server, tool}`) | Wrapper observes `tools/list` and `tools/call` replies | Pass `_meta` through in tool `details` |
| Exact tool-call identity | None | `execute(_toolCallId, ...)` ignores the id | Argument-based join, fails closed for identical concurrent calls | Same `details` change plus the id |
| Model visibility | Ignored | Ignored | Wire-level block by MCP tool name | Honor `_meta.ui.visibility` or a host filter |
| Default transport factory | Private file path | `createMcpExtension({createTransport})` public; `createDefaultTransport` and `getMcpToolExposure` still only in `dist/extensions/mcp/*.js` (package `exports` blocks subpaths) | `loadDefaultTransport`, `hiddenIn` with parity test | Export both from the package root |
| App tool calls through hooks | No route | `ctx.executeTool` only inside a running tool; `_executeNestedToolCall` private | Bypass of `tool_call` hooks, documented | Host-callable pipeline entry (hooks, permissions, trust) |
| Authenticated resource reads | Via wrapper | `read_mcp_resource` filters `ui://`; `McpServerConnection.readResource` not exported | Wrapper sends `resources/read` | Host handle to a server connection |
| Stateless protocol `2026-07-28` | n/a | `McpClient` `protocol: "auto"` (initialize first), capabilities in per-request `_meta` | Unsupported, fails closed | Resolved by a `capabilities` option |

Security review of 1.10.0 (independent, five new real-Pi-extension tests in `src/main/mcp-apps/pi-integration.test.mts`): no Critical/High finding. App-only tools stay unreachable for Pi-originated calls including collision-hashed names; identical concurrent calls bind to no app; sessions with the same server name are isolated. Low: a stale buffered result could bind to a later identical call whose JSON-RPC call failed (reasoned, not reproduced); no per-thread cap on renderer-created frames. Medium (unchanged): guest tool calls bypass Pi hooks.

## Upstream blockers before production

- Pi: expose MCP `_meta` and a host capability option on its MCP client; route host-initiated MCP tool calls through the tool pipeline (hooks, permissions, project trust, exposure); honor `_meta.ui.visibility` natively; export the default transport factory; carry Pi's `toolCallId` (or the JSON-RPC id) on MCP results so hosts need no argument-based correlation.
- `@assistant-ui/react-pi`: project `mcp.app` onto tool-call parts, or accept host-supplied app metadata. Related, context only: assistant-ui issue #11300 and PR #11301 (host-resolved MCP app metadata for runtime-independent rendering).
- `@assistant-ui/react`: a sandbox host usable without an `http(s)` parent origin.

Until then this stays an opt-in experiment, not production-ready.

## Tests

Unit tests co-located under `src/main/mcp-apps`, `src/main/app-frames.test.mts`, `src/renderer/app-guest.test.ts`, `src/preload/index.test.mts`. Packaged E2E: `npm run test:e2e:mcp-apps` (after `npm run pack`; same Xvfb requirements as [packaged E2E](packaged-e2e.md)). It covers flag-off behavior, the flag-only state (app renders, guest and bridge calls denied, an audit log shows no request reached the MCP server), inline render, interaction, negative guest probe, unauthorized and cross-thread/cross-workspace bridge calls, fallback on a failing app, a renderer reload (frames gone, app-only tool still blocked for the model, a new app still works), and teardown on thread switch and deletion.

`npm run test:e2e:coexistence` runs both mechanisms in one live session: no graphical chunk loads on a clean desktop even with the flag on; both frame leases survive each other's interactions and releases; native guests and IPC cannot reach MCP tools and vice versa; streaming leaves both frames mounted; a second thread inherits nothing; a renderer reload revokes and then recovers both; thread deletion tears both down. See [packaged E2E](packaged-e2e.md).
