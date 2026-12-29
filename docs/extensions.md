# Desktop extension contributions

A normal Pi extension can opt into the desktop's native Extensions menu,
left sidebar, right sidebar, composer, header or footer.
Register a Pi command, then emit the following event in `session_start`:

```ts
pi.events.emit("pi-desktop:menu", {
  label: "Action label",
  command: "command-name",
});
```

Omit `location` (or use `"menu"`) for the native Extensions menu. Use
`location: "sidebar"` for a button below the thread list,
`location: "right-sidebar"` for a button in the optional right panel, or
`location: "composer"` for an item in the compact Extensions selector next
to the model picker. Use `"header"` or `"footer"` for compact command selectors
in the desktop header or status bar. Alternatively, use `locations` instead of
`location` to show the same command in several places:

```ts
pi.events.emit("pi-desktop:menu", {
  label: "Run tests",
  command: "run-tests",
  locations: ["menu", "sidebar", "composer"],
});
```

The first valid registration for a command still wins, unless you explicitly
replace it with a complete new contribution (`replace: true`). The locations
are replaced, not merged; omitting both location fields defaults to the menu.
Repeated locations in the array are deduplicated. To remove the contribution,
emit `{ command: "run-tests", label: null }`. This removes the UI entries,
not the underlying Pi command.

```ts
pi.events.emit("pi-desktop:menu", {
  label: "Retry tests",
  command: "run-tests",
  locations: ["sidebar", "composer"],
  replace: true,
});
```

Empty extension sections are hidden. The right sidebar appears only when it
has commands or widgets for the selected session. It scrolls independently
and can be collapsed locally; the toggle is not persisted.

The command is the name of an existing extension command, without a leading
slash or arguments. The label is plain text (1–120 characters). Command names
use letters, digits, underscores, dots, colons or hyphens, beginning with a
letter or digit. Invalid contributions (including both location fields together) and ordinary duplicate registrations are ignored.

Only the selected live Pi session's contributions appear on any surface. A saved session that
has not yet been opened by the adapter has no contributions. Commands are
disabled during an agent run. Activating a contribution invokes the native command in that
session, not a model prompt. The event is harmless in the Pi CLI.

## Keyboard shortcuts

A native menu contribution may also specify an optional Electron accelerator:

```ts
pi.events.emit("pi-desktop:menu", {
  label: "Run tests",
  command: "run-tests",
  accelerator: "CmdOrCtrl+Shift+T",
});
```

This first version accepts only the literal form `CmdOrCtrl+Shift+Letter`
(uppercase ASCII letter). Available letters are B, D, E, G, K, L, M, T and U.
Common application, editing and OS shortcuts are reserved. Invalid or reserved
accelerators invalidate the contribution; an accelerator requires `"menu"`
among its locations. Shortcuts are local to the application, not global.
The OS or keyboard layout may still intercept a combination.

If multiple available menu commands in the selected session request the same
shortcut, the first in registration order gets it; the other commands remain
clickable without a shortcut. Replacing or removing a contribution recalculates
the allocation. As with other fields, replacement is complete: omit
`accelerator` in a replacement to remove it. Only registered, selected-session
commands can execute, and shortcuts are disabled during agent runs.

## Live UI (built in)

Ask the agent in chat to create, move, update or remove a dashboard, status
or prompt template. The native `live-ui` extension registers the `live_ui`
tool by default. It reuses the same plain-text contribution limits and five
widget locations below, without adding renderer code or IPC. The agent may
also create or update relevant contributions proactively during a task,
without an explicit UI request. It should respect user preferences, reuse
existing contributions and avoid clutter. For example:

- “Put a project dashboard on the right with the results of the last test run.”
- “Move the dashboard to the header.”
- “Add a prompt template for reviewing my Git changes.”
- “Reset my Live UI.”

The tool lists and resets only its own contributions. IDs are local to the
current live session and use the reserved `live-ui:` prefix internally;
other extension events cannot modify that namespace. The 16-item per-kind
limits are shared with normal extensions. Updates replace whole entries;
widgets and statuses are snapshots, not automatic background monitors.
The agent cannot register commands, shortcuts, HTML or executable UI through
this tool. Prompt templates only insert drafts. Nothing is persisted across
session shutdown. To opt out, add `"-builtin:live-ui"` to the native Pi
`extensions` setting and reload the selected saved thread (or restart pi-desktop).

### Scope and programmable extensions

Live UI is a model-callable adapter to existing desktop contribution
primitives, not a general-purpose UI specification or an interoperability
protocol such as AG-UI. It does not replace the native Pi extension API.

For programmable behavior, write a normal Pi TypeScript extension using
Pi's tools, commands and lifecycle events. It can update native widgets and
status in response to events, attach registered command actions, contribute
shortcuts and send notifications. The agent can help author such an extension;
review its code and load it only from a trusted source. Native extensions
execute with the Pi process's OS permissions, not inside a renderer sandbox.

Ask Pi to reload resources after creating or editing an extension, skill or
prompt. The built-in `reload_resources` tool requests a reload after the current
run settles; it never evicts an active session. Use `/reload` in an idle, saved
conversation if no model is available. The desktop uses the published
assistant-ui [idle eviction API](https://github.com/assistant-ui/assistant-ui/pull/11328)
to close that session and reopen its saved history through Pi's normal resource
loader. The thread ID, messages and drafts are preserved; Pi restores the saved
model and thinking level on a best-effort basis. Other live threads are not
evicted. Running, compacting, queued or unsaved sessions cannot
be reloaded. Project trust remains the decision made when the workspace was
opened; restart to reconsider trust. The model can deliberately request
activation of newly written native code with OS permissions under the existing project trust decision. There is no file
watcher. Disable the native integration using `"-builtin:reload-resources"` in
Pi settings and restart or reload. The model receives a fresh-session custom
message and continues only after successful reload with unchanged model
selection; a continuation cannot request another reload until a user prompt.
The adapter may still be releasing its active prompt operation at settlement;
the host retries only that pre-eviction refusal for up to two seconds, never
retries teardown or resource loading, and discards superseded requests.

Pi reloads the same thread’s resource loader and settings, so edits to an
existing extension file take effect. If Pi reports an extension loading error,
other extensions may still be available. Fix the file and reload again. If
Pi cannot restore the previous model or thinking level (including when a
provider has been removed), the desktop keeps the refreshed session and shows
the previous and current selections in a warning. Check the model picker before
continuing. Reload does not invoke another model-selection operation; doing so
would run native `model_select` hooks and could require interactive approval.
[Pi #8810](https://github.com/earendil-works/pi/issues/8810) is a known
limitation affecting extension-defined models during native SDK startup.

The pinned adapter includes the native shutdown fix in [assistant-ui #11513](https://github.com/assistant-ui/assistant-ui/pull/11513).
The strict Pi model-restoration regression remains tracked until the upstream
fix is published. With the pinned adapter, blocking interactive prompts
(e.g. `ctx.ui.confirm`) in `session_start` or `resources_discover` cannot be
answered during a cold open, including reload: the adapter attaches
subscribers after startup completes. An extension that waits for such a
prompt can stall indefinitely without an explicit timeout or abort signal.
Avoid blocking prompts in startup hooks; ask from a command or tool after
startup instead. The desktop does not auto-approve requests or implement an
alternate approval channel. If cold startup fails after an extension has
published contributions, the adapter may not emit shutdown. Explicit thread
deletion therefore retains a narrow desktop-owned contribution cleanup;
it cannot clean arbitrary extension-owned resources.

Session-scoped contributions (including native app leases, themes and Live UI)
are cleared during eviction. Extensions can publish fresh contributions on
`session_start`; ephemeral Live UI is not restored from the transcript.
Reload activates normal extensions through the existing lifecycle; it does not
expand the graphical component vocabulary. Arbitrary React/HTML is not supported by the text-widget contribution API. Native extensions may instead contribute an isolated app (below).
Consider established rich-UI standards such as MCP Apps separately when a
concrete requirement justifies them; do not extend Live UI into a custom UI
language.

## Status and text widgets

Extensions can also publish dynamic, plain-text information with Pi events:

```ts
pi.events.emit("pi-desktop:status", {
  id: "git",
  text: "main · 3 modified",
});
pi.events.emit("pi-desktop:widget", {
  id: "project",
  title: "Project status",
  lines: ["Build: successful", "Tests: 104 passed"],
});
```

Emit again with the same ID to replace a contribution. Remove it with
`{ id: "git", text: null }` or `{ id: "project", lines: null }` respectively.
Widgets default to the left sidebar (`"sidebar"`). Set `location` to
`"right-sidebar"`, `"composer"`, `"header"` or `"footer"` to move them to
another graphical command location. Composer widgets appear below the stock
composer; header widgets appear below the header and footer widgets above the
status bar. Horizontal widget strips are bounded and scrollable and disappear
when empty, including when there are no footer commands or statuses.
Updating a widget replaces its location as well as its text; removal only needs
its ID and null lines.
Widget titles are optional (default to the ID). IDs use the same syntax as
command names; choose extension-specific IDs to avoid collisions. Each live
session may hold up to 16 statuses and 16 widgets. Status text is limited
to 160 characters, widget titles to 120 and widgets to 1–12 lines of up to
240 characters each. Text is trimmed, control characters are rejected and
invalid payloads are ignored. Only the selected session is displayed, even
during agent runs; nothing is persisted or replayed after shutdown.

### Widget actions and collapse

```ts
pi.events.emit("pi-desktop:widget", {
  id: "git",
  title: "Git status",
  lines: ["Branch: main", "3 modified files"],
  collapsible: true,
  actions: [
    { label: "Show diff", command: "git-diff" },
    { label: "Run tests", command: "run-tests" },
  ],
});
```

A widget may have up to four distinct registered extension commands, with
the same label and command limits as menu contributions. Commands need not
also be registered in the menu; unavailable commands are hidden. Widget actions
use the same selected-session, idle and stale-action checks as command selectors.
When `collapsible: true`, the widget starts expanded and the user may collapse
it locally. Omitted or false preserves the original static card.

## Prompt templates

```ts
pi.events.emit("pi-desktop:prompt", {
  id: "review",
  label: "Review changes",
  text: "Review my current Git changes for bugs.",
});
```

The composer gets a compact Prompts selector when the selected live session
offers templates. Selecting one inserts it into the stock composer, appending
after two newlines when a draft already exists. It never submits a message or
executes a command. Templates are unavailable while the agent is running or
the composer cannot edit. Re-emit the ID to replace it, or remove with
`{ id: "review", text: null }`. Each session supports up to 16 templates,
labels up to 120 characters and nonblank plain text up to 8,000 characters
(including newlines and tabs). Templates are not persisted by the desktop.

## Notifications

```ts
pi.events.emit("pi-desktop:notify", {
  message: "Build completed",
  type: "info",
});
```

The optional type is `"info"` (default), `"warning"` or `"error"`.
Messages are plain text (1–240 characters). Notifications use the operating
system's notification service when supported, only at emission time from the
selected live session. They are not queued or replayed, and have no actions.

These are desktop-specific events, not overrides of native Pi TUI APIs.
They are harmless in the Pi CLI. No custom HTML, JavaScript, React components
or terminal widget factories are injected into the main renderer. Native apps
(below) run in a separate sandbox.

Install extensions through Pi as usual and ask Pi to reload resources or use `/reload` on an idle, saved thread to load changes.
Project-local extensions remain subject to Pi project trust. No desktop-specific
loader or additional permissions are provided. The official build ships no
user extensions.

## Native app contributions

A trusted native Pi extension can provide self-contained HTML documents (including CSS and JavaScript) at any existing widget location: `sidebar`, `right-sidebar`, `header`, `composer`, or `footer`. Up to eight apps can coexist per live session, including multiple at the same location. Re-emit an existing ID to replace its content, handlers or location; remove it with `{ id, html: null }`. A ninth distinct ID is ignored until an existing app is removed. Each app has its own frame lease. Horizontal surfaces use host-owned height budgets (15% of window height at header/footer, 20% at composer) and scroll rather than replace the conversation; sidebar apps stack vertically. An empty surface renders nothing. Use Pi's normal extension discovery and reload the selected thread to activate new files; no custom loader, separate MCP server or change to Live UI.

```ts
pi.on("session_start", () => {
  pi.events.emit("pi-desktop:app", {
    id: "overview",
    title: "Overview",
    location: "right-sidebar",
    html: "<!doctype html><h2>Overview</h2>",
    tools: {
      refresh: async () => ({ content: [{ type: "text", text: "Ready" }] }),
    },
  });
});
```

The view may work entirely locally or use the official [MCP Apps (SEP-1865) SDK](https://github.com/modelcontextprotocol/ext-apps) (`@modelcontextprotocol/ext-apps`, `AppBridge` without an MCP client). The desktop exposes only this view-to-host subset: `ui/initialize`, `ui/notifications/initialized`, `ping`, `ui/notifications/size-changed`, and `tools/call` after initialization when local handlers are present. This is not a complete MCP deployment; the local contribution and handler dispatch are desktop-specific. No arbitrary Pi tools, model-context updates, links or resource reads. Results are limited to MCP text content, optional JSON structuredContent and optional isError. Extensions validate their own handler arguments and decide whether an operation needs confirmation. Handlers execute with native extension OS permissions; they are not routed through Pi's tool pipeline. Only explicitly contributed functions are callable while their session is selected and idle. An idle check is not a lock against later agent activity.

Limits: eight apps per session, 256 Ki characters HTML per app, up to four named handlers per app, 16 Ki characters JSON arguments, 64 Ki characters result, one outstanding handler per app ID and eight per live session, including across replacement/removal of an ID. The guest runs in an opaque sandbox with inline JS/CSS only, no Node/preload access, no nested frames, forms or popups. The host-owned document CSP restricts resource loads and fetches; Chromium’s `Connection-Allowlist: ()` response header adds a deny-all connection policy, including the tested WebRTC STUN path (see #396). This requires a supporting Chromium runtime: the pinned Electron 45.8.2 (Chromium 156.0.8078.159) is verified by the controlled experiment. Keep the existing Electron pin and rerun the packaged network regression on runtime changes; withhold native app support or fail closed on known unsupported runtimes. This is not an OS network sandbox or proof of zero egress: DNS/speculation, TURN TCP, WebTransport, IPv6 and other platform-specific paths remain unverified. The app frame is released on collapse, replacement/removal, thread switch/delete, shutdown and renderer reload/crash. A handler already executing cannot be forcibly cancelled; its late reply is discarded after release. The app descriptor contains no HTML or handlers. Contributions are ephemeral and are not replayed from transcripts. No app is bundled in the official distribution. The existing text-widget APIs and Live UI remain unchanged.

For interactive views, bundle the SDK's `App` into a self-contained HTML document at build time (no runtime CDN). The host uses the SDK's protocol implementation, a small opaque-origin frame transport that validates messages without logging payloads, and Zod's jitless mode to preserve the strict renderer CSP. See [comparison PR #361](https://github.com/tbrandenburg/pi-desktop/pull/361) for the actual packaged experiment; generative-frame was blocked by the inherited `srcdoc` CSP.

The native app renderer and SDK are lazy-loaded only when an app is shown. A guest cannot navigate to a new document (including reloading itself); a document-navigation attempt revokes its lease before outstanding results can return. Collapse and reopen the right sidebar, re-emit the app, or switch away and back to obtain a fresh lease. Same-document anchor navigation does not revoke the lease. Rapid remounts use the newest eligible open request for that app version; late release of an older lease cannot revoke a newer one. Replacing, removing, moving or revoking one app does not invalidate its siblings. This does not cancel native code already executing.

## Design system contributions

Optional trusted native extensions can supply a palette for the selected live session. No theme extension is shipped. The user's Electron appearance setting still chooses light or dark; a contribution cannot switch it.

```ts
pi.events.emit("pi-desktop:theme", {
  id: "brand",
  light: {
    "--color-background-primary": "#faf6ee",
    "--color-background-secondary": "#eee5d7",
    "--color-text-primary": "#45372b",
    "--color-background-inverse": "#8a6040",
    "--color-text-inverse": "#ffffff",
    "--border-radius-lg": "16px",
  },
  dark: {
    "--color-background-primary": "#202830",
    "--color-text-primary": "#edf4f7",
  },
});
// Restore the effective distribution/default stylesheet:
pi.events.emit("pi-desktop:theme", { id: "brand", remove: true });
```

One theme per live session; publish the same ID to replace it, or remove that ID before contributing another. Both maps are required and may be partial/empty. Omitted values revert to the effective stylesheet, including after a same-ID update. The theme is neither persisted nor available on a clean, uninitialized thread. Switching threads or deleting/shutting down the session restores the relevant cascade. A live session's theme survives a renderer reload. There is no model-callable theme tool.

Supported keys are a deliberate subset of the standard MCP Apps style vocabulary, mapped to existing native CSS variables (see `src/shared/desktop-theme.ts`): primary/secondary/tertiary/inverse background; primary/secondary/inverse/danger text; primary border and ring; sans/mono font families; large radius. Inverse background/text map to the native primary action pair. Primary text also sets native card/popover/secondary/accent foregrounds; secondary/tertiary background sets the corresponding related surfaces. The medium radius exported to guests is derived from the native large radius. Colors accept only 3- or 6-digit hex; font stacks are bounded plain family names, no URLs or font loading; radius is an integer 0–32px. Unknown keys, CSS rules, layout changes, appearance overrides and invalid values are rejected as a whole. Extensions should choose accessible contrast; validation is not a contrast certification. Full distribution CSS remains a trusted build-time feature.

All graphical surfaces receive the effective computed values through official MCP Apps `hostContext.styles.variables`, with `theme` and standard `ui/notifications/host-context-changed` updates via AppBridge. No frame reload or new IPC method is required. Apps can opt into them with the SDK's own helpers:

```ts
import { App, applyDocumentTheme, applyHostStyleVariables } from "@modelcontextprotocol/ext-apps";
const app = new App({ name: "Overview", version: "1" }, {});
const apply = (ctx: ReturnType<typeof app.getHostContext>) => {
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
};
app.addEventListener("hostcontextchanged", apply);
await app.connect();
apply(app.getHostContext());
```

Use the variables in guest CSS (with local fallbacks), e.g. `background: var(--color-background-primary, white)`. The host supplies tokens, not arbitrary guest CSS or a component framework. A guest may ignore them. No network fonts, new CSP privileges, forced styling, extra placement API, custom spacing vocabulary or application-specific palette is introduced.

## Optional HTML control baseline

The host uses a small, shared, token-driven stylesheet for desktop-owned native dropdowns and scrollbars. Stock assistant-ui controls remain unchanged. Graphical apps can opt in to the same stylesheet for standard HTML buttons, text inputs, textareas, selects, checkboxes and radio buttons, including focus, hover, invalid and disabled states. It preserves native HTML interaction and accessibility semantics; it does not replace browser popups or add a component framework.

The stylesheet is `src/shared/control-baseline.css` in the source checkout, and `design/controls.css` under `process.resourcesPath` in a packaged installation. An extension can bundle it at build time or read that local file with its existing native Node permissions, then include it inline in the app document. For example:

```ts
import { readFileSync } from "node:fs";
import { join } from "node:path";
const controls = readFileSync(join(process.resourcesPath, "design", "controls.css"), "utf8");
const html = `<!doctype html><html><head><style>${controls}</style></head>
<body data-pi-controls><label>Project <input type="text"></label>
<button data-variant="primary">Apply</button></body></html>`;
```

In development, read the source file instead. Include the SDK theme helper from the previous section in interactive apps to consume the host's effective tokens. The `data-pi-controls` attribute scopes common control styles to that element and descendants; the included stylesheet also gives the guest document subtle theme-aware scrollbars. Guest CSS can override the low-specificity baseline. No stylesheet is injected into existing apps, and no new guest network, file or preload access is granted. Do not fetch it from the iframe. A regular extension that does not include the baseline is unaffected.

The baseline uses existing standard MCP Apps tokens, native browser controls and modest geometry defaults. Native dropdowns remain compact. Forced-colors mode retains OS scrollbar and focus behavior. It is not a guarantee of accessibility compliance or pixel-identical controls across operating systems. Distribution authors can customize the trusted shared CSS at build time; runtime design contributions remain validated tokens only.
