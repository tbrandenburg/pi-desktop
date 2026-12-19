# Inline MCP Apps integration status

Tracks [#352](https://github.com/tbrandenburg/pi-desktop/issues/352). This is a staged integration, not an experimental feature offered to users.

## Supported today

Native Pi extension HTML apps already use the official MCP Apps AppBridge with explicitly contributed local handlers, a bounded per-session registry, opaque-origin custom-scheme documents, restrictive CSP, exact frame leases and standard appearance tokens. The shared `GuestFrame` component extracts the renderer used by those supported apps. Their authorization, message limits and lifecycle remain unchanged. No second MCP client, credentials, network permissions or upstream patches are introduced.

With Pi 1.10.0, inline MCP Apps originating from MCP servers are unavailable. Pi's normal extension and assistant-ui's stock tool cards are unchanged. There are no experimental MCP Apps switches, preload channels, custom tool-fallback/group overrides or dormant transport interceptors. Native apps do not depend on MCP server availability.

## Upstream prerequisites

Activate only the functionality supported by published Pi and assistant-ui APIs. Do not infer support from a package version, tool arguments, a raw URI or untrusted renderer metadata.

| Needed | Current gap in Pi 1.10.0 / assistant-ui | Activation requirement |
| --- | --- | --- |
| Advertise MCP Apps capability | Pi's low-level MCP client accepts capabilities, but the coding-agent MCP extension does not expose them | Public extension option; support the negotiated protocol, including stateless requests when applicable |
| Tool-to-app association | Pi drops MCP result metadata; the wire reply is not associated with the Pi tool-call ID | Authoritative app announcement, result metadata and exact session/server/tool-call identity available to the host |
| Model/app visibility | Pi does not honor MCP Apps visibility | Pi enforces visibility before exposing and executing model tools |
| Resource loading | No supported host handle to Pi's authenticated MCP connection for announced `ui://` resources | Read only the resource authorized for the exact call, through Pi's existing connection; validate MIME and size |
| App-initiated tools | No supported host entry point through the live session's tool-call authorization | Keep guest tool calls unavailable unless the public path preserves Pi's permission hooks, app visibility, server identity and frame lease |
| Rendering | Stock assistant-ui `McpAppView` needs an incompatible sandbox for the packaged offline `file://` app | Reuse the isolated AppBridge guest, or adopt a published upstream view only after equivalent isolation is demonstrated |

Upstream Pi request: [#13125](https://github.com/earendil-works/pi/issues/13125). The released assistant-ui components from [#11326](https://github.com/assistant-ui/assistant-ui/pull/11326) and [#11327](https://github.com/assistant-ui/assistant-ui/pull/11327) address host-resolved app metadata/rendering seams, not Pi authorization. See the [packaged view spike](mcp-app-view-spike.md).

## Activation checklist

- Implement a small host adapter using the actual published Pi contract. Retain the stock tool result whenever the necessary trusted metadata or authorization is absent or ambiguous.
- A render-only path may be activated first if capability negotiation, exact binding, model visibility and resource authorization are supported. Do not advertise guest tool execution or provide a call handler that bypasses Pi.
- Reuse the existing guest sandbox, keep resource leases bound to the exact thread/call/session, bound per-thread resources and clean up on release, reload, navigation and session shutdown.
- Preserve collapsed-group semantics; exercise real tool fallback and persisted-thread behavior and confirm no unauthorized app appears. Require tests for account/server/thread isolation, exact call identity, hidden tools, resource rejection, permissions, late responses, missing capabilities and ordinary fallback.
- Run the existing packaged standard, native and SDK app suites; add inline and coexistence acceptance when the public adapter exists. Review screenshots and actual CI results before enabling inline rendering. Keep upstream source drift and the package lockstep gates.

## Research history

The prior experimental implementation and its fixture tests are preserved in [commit 39699383](https://github.com/tbrandenburg/pi-desktop/tree/39699383cc86c9237f90a263556422c402e97c42) and the [research notes at that revision](https://github.com/tbrandenburg/pi-desktop/blob/39699383cc86c9237f90a263556422c402e97c42/docs/mcp-apps-experiment.md). Its private default transport import, capability rewriting, exposure mirror, argument-based correlation, raw MCP requests and hook-bypass switch are intentionally not part of the production tree. Those historical tests verified the experiment, not a supported Pi integration; reintroduce the relevant behavioral and security assertions against the eventual public API, not the old mechanism.
