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
`extensions` setting and restart pi-desktop.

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

Today, restart pi-desktop to load new or changed extension files. Native
in-session resource reload is tracked in [#357](https://github.com/tbrandenburg/pi-desktop/issues/357)
and depends on [upstream adapter support](https://github.com/assistant-ui/assistant-ui/issues/11302).
Reload would activate normal extensions through the existing lifecycle; it
would not expand the graphical component vocabulary. Arbitrary React/HTML
widgets, charts and custom forms are not supported by this contribution API.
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
or terminal widget factories are transported to the renderer.

Install extensions through Pi as usual and restart pi-desktop to load changes.
Project-local extensions remain subject to Pi project trust. No desktop-specific
loader or additional permissions are provided. The official build ships no
user extensions.
