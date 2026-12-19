<div align="center">

<img src="assets/icon.png" width="96" height="96" alt="pi-desktop icon" />

# pi-desktop

**A portable AI agent desktop app for everyone — no vendor lock-in, no dev tools required.**

[![CI](https://github.com/tbrandenburg/pi-desktop/actions/workflows/ci.yml/badge.svg)](https://github.com/tbrandenburg/pi-desktop/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/tbrandenburg/pi-desktop)](https://github.com/tbrandenburg/pi-desktop/releases/latest)
[![npm](https://img.shields.io/npm/v/%40tbrandenburg%2Fpi-desktop)](https://www.npmjs.com/package/@tbrandenburg/pi-desktop)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D22.19-brightgreen)](.nvmrc)
[![Pi](https://img.shields.io/badge/Pi-1.10.0-blue)](https://github.com/earendil-works/pi)
[![assistant-ui](https://img.shields.io/badge/assistant--ui-0.15.43-blue)](https://github.com/assistant-ui/assistant-ui)
[![Electron](https://img.shields.io/badge/electron-45-9feaf9?logo=electron&logoColor=black)](package.json)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)

[Website & Live UI demo](https://tbrandenburg.github.io/pi-desktop/) •
[Getting Started](#getting-started) •
[Features](#features) •
[UI extendability](#ui-extendability) •
[Configuration](#configuration) •
[Philosophy](#philosophy) •
[Architecture](#architecture) •
[Scripts](#scripts) •
[Contributing](#contributing) •
[Releases](https://github.com/tbrandenburg/pi-desktop/releases)

</div>

---

> [!NOTE]
> 💬 **Feedback very welcome.** Drop rough edges, missing pieces, or "this
> almost worked for me" moments in the
> [feedback thread](https://github.com/tbrandenburg/pi-desktop/discussions/80) —
> no need for a formal bug report if it's not quite one yet.

pi-desktop is a downloadable, double-click desktop app that runs a real
**agent** — not just a chat box — built on
[Pi](https://github.com/earendil-works/pi), [assistant-ui](https://github.com/assistant-ui/assistant-ui)
and [Electron](https://www.electronjs.org/).

Use the same models, tools, extensions, skills, credentials and conversations
as the Pi CLI, with a graphical chat interface, searchable model picker,
streaming Markdown and one-click cancellation.

**No vendor lock-in.** Choose from Pi's supported providers, custom API
endpoints or your own provider extensions. pi-desktop does not implement
another agent runtime or provider catalog.

**Build your own distribution.** Use the [pi-desktop distribution template](https://github.com/tbrandenburg/pi-desktop-distribution-template)
to ship your own model providers, native Pi extensions, settings and branding
as Windows, Linux and macOS binaries — without forking or patching pi-desktop.

<div align="center">

<img src="assets/screenshot.png" alt="pi-desktop running a real packaged chat with streaming Markdown and a model picker" width="850" />

<sub>Actual packaged application, captured with an isolated deterministic test provider.</sub>

<br />

[**Download pi-desktop**](https://github.com/tbrandenburg/pi-desktop/releases/latest)

</div>

## Features

### Present

- **Any model, any provider** 🌐 — Use Pi's built-in model catalog, custom
  endpoints in `models.json`, and providers registered by Pi extensions.
  The desktop uses existing Pi credentials rather than a separate key store.
- **Real agent, not just chat** 🤖 — Pi's native agent loop and configured
  tools, including reading, editing, writing and running commands.
  Extension confirmation requests are shown in the UI.
- **Streaming conversation** 💬 — assistant-ui provides streaming Markdown,
  code blocks, conversation history, model selection and cancellation.
- **Resumable sessions** 💾 — Pi's normal JSONL conversation files,
  scoped to a selected workspace and reopened after restart.
- **Your Pi setup** 🧩 — Native configuration, skills, prompts and
  user-installed extensions. No desktop-specific provider plugins.
- **Native workspace selection** 📂 — Choose a folder on first launch, then
  automatically reopen the last workspace. Switch using File → Open Workspace.
- **Appearance** — Follow the system theme automatically, or choose Light or
  Dark in View → Appearance. The preference is remembered across restarts.
- **Security boundary** 🔒 — Sandboxed renderer, validated IPC and
  workspace-scoped session access. Pi project trust controls project
  resource loading.
- **No dev tools required** 📦 — Prebuilt Linux, Windows and macOS downloads.

### Experimental (off by default)

- **Inline MCP Apps** — Set `PI_DESKTOP_EXPERIMENTAL_MCP_APPS=1` before launch
  to render MCP Apps (`_meta.ui.resourceUri`, `ui://` resources) inline for
  Pi's MCP tools. Live turns only, HTML apps only, no network access for the
  app, never enabled in official builds by default and not for production use.
  Shares the sandboxed AppBridge renderer with native sidebar apps but keeps its
  own authorization. App-initiated tool calls are disabled by default because
  they bypass Pi's `tool_call` hooks, permission extensions and approvals; a
  second opt-in, `PI_DESKTOP_EXPERIMENTAL_MCP_APP_TOOL_CALLS=1` (requires the
  first flag), enables them, states the bypass in the startup security notice and logs a warning. See [MCP Apps experiment](docs/mcp-apps-experiment.md).

## UI extendability

**Live UI ✨** — Ask the agent to create, move, update or remove desktop
widgets, status information and prompt templates in real time. The agent may
also adapt these surfaces proactively when useful to the task. The built-in
`live_ui` tool uses the existing session-scoped UI surfaces; no restart or
additional extension installation is needed for changes. These are plain-text
snapshots, not background monitors. [Details and opt-out](docs/extensions.md#live-ui-built-in).

### Live UI in action

Just chat with the agent to change the desktop — no settings panel or manual
layout editor is needed. Expand a scenario below to see the whole interface
before and after a request.

<details open>
<summary><strong>Default</strong></summary>

<img src="assets/live-ui-demo/default.svg" width="850" alt="Default — How can I help with your project?" />

</details>

<details>
<summary><strong>Dashboard</strong> — “Add a project dashboard on the right.”</summary>

<img src="assets/live-ui-demo/dashboard.svg" width="850" alt="Dashboard — Add a project dashboard on the right." />

</details>

<details>
<summary><strong>Move widget</strong> — “Move the dashboard to the header.”</summary>

<img src="assets/live-ui-demo/move-widget.svg" width="850" alt="Move widget — Move the dashboard to the header." />

</details>

<details>
<summary><strong>Task list</strong> — “Show my remaining tasks in the left sidebar.”</summary>

<img src="assets/live-ui-demo/task-list.svg" width="850" alt="Task list — Show my remaining tasks in the left sidebar." />

</details>

<details>
<summary><strong>Live status</strong> — “Show the build status at the bottom.”</summary>

<img src="assets/live-ui-demo/live-status.svg" width="850" alt="Live status — Show the build status at the bottom." />

</details>

<details>
<summary><strong>Prompt template</strong> — “Add a reusable prompt for code reviews.”</summary>

<img src="assets/live-ui-demo/prompt-template.svg" width="850" alt="Prompt template — Add a reusable prompt for code reviews." />

</details>

<details>
<summary><strong>Composer widget</strong> — “Show my context above the message input.”</summary>

<img src="assets/live-ui-demo/composer-widget.svg" width="850" alt="Composer widget — Show my context above the message input." />

</details>

<details>
<summary><strong>Reset UI</strong> — “Reset my Live UI.”</summary>

<img src="assets/live-ui-demo/reset-ui.svg" width="850" alt="Reset UI — Reset my Live UI." />

</details>

For the original button-switching experience, open
[the standalone interactive demo](assets/live-ui-demo/index.html) in a browser from a local
checkout (keep the SVGs alongside it). It includes all eight scenarios,
Previous/Next navigation and a working prompt-template draft insertion.

*Illustrative UI mockups, not screenshots of the packaged application.
Example project data is fictional; scenarios are independent snapshots.
The demo does not execute the Pi agent or change a real desktop.*

Normal Pi extensions can contribute commands in six locations, native
keyboard shortcuts, live status, interactive text widgets in five locations,
prompt templates, notifications and isolated HTML apps across all five existing widget locations. Up to eight apps can coexist per live session.
Optional distribution branding and validated session design tokens propagate to graphical apps through the official MCP Apps styling context. Local apps may use the MCP Apps view-to-host protocol with explicit extension handlers, without an MCP server. No upstream UI patches are needed.

<div align="center">

<img src="assets/ui-extendability.svg" width="850" alt="UI coverage diagram: green marks implemented desktop extension surfaces, yellow marks future MCP Apps inside chat and optional welcome shortcuts, and red marks upstream-owned thread and message UI." />

<sub>Illustrative overview of the development branch, not an application screenshot.</sub>

</div>

Green denotes supported desktop extension surfaces; red denotes UI deliberately
left under assistant-ui ownership. Yellow denotes exploratory ideas, including
future [MCP Apps](https://modelcontextprotocol.io/extensions/apps/overview)
for interactive content in chat. MCP Apps are available only as an opt-in experiment
(see [MCP Apps experiment](docs/mcp-apps-experiment.md)); the goal is to
retain the existing Pi runtime and provider configuration, subject to secure
host integration.

See [desktop extension contributions](docs/extensions.md) for the current API
and examples.

## Getting started

### Run with npx

Already have Node.js (>=22.19.0)? Launch the official desktop app directly
from your terminal, available on [npm](https://www.npmjs.com/package/@tbrandenburg/pi-desktop)
since v0.13.7:

```bash
npx @tbrandenburg/pi-desktop
# Open the current directory as your workspace
npx @tbrandenburg/pi-desktop .
```

Or install globally and launch whenever you like:

```bash
npm install -g @tbrandenburg/pi-desktop
pi-desktop
```

The launcher downloads and verifies the matching release binary on first run
and reuses it from a local cache on subsequent runs. No source build or
separate Electron installation is needed. It supports Linux (x64), Windows
(x64), and macOS (Intel / Apple Silicon), subject to the same OS requirements
as the standalone downloads. See [npm launcher details](npm/README.md).

### Download a standalone app

**Just want to run the app?** Download the latest available build from
[Releases](https://github.com/tbrandenburg/pi-desktop/releases/latest).

| Platform | Download |
| --- | --- |
| Linux (x64) | AppImage |
| Windows (x64) | Portable executable |
| macOS (Intel / Apple Silicon) | Universal DMG or ZIP |

On Linux, make the AppImage executable and launch it. Some distributions
require FUSE (`libfuse2` or `libfuse2t64`). On macOS, builds are currently
unsigned; consult the release notes and your OS security policy.

This README describes the current development branch; individual release notes
list the features available in each published version.

Choose a workspace, open the model picker, select a configured model and
start chatting. If your provider requires an API key, use **File → Manage API keys…** to enter, replace or remove a local key. Existing Pi CLI credentials and providers without personal keys require no extra setup. If Pi rejects a model selection or message because credentials are missing, the error notice also opens the same settings dialog. A fresh setup needs an available
provider; no paid or free account is provisioned automatically.

**Want to build or hack on it?**

Use Node 24 (see [`.nvmrc`](.nvmrc)).

```bash
npm ci
npm run dev
```

This builds and launches the actual Electron app. There is no dev web server
or browser bridge.

> Prefer `make`? `make install && make run` does the same thing.

## Configuration

The official packaged app keeps desktop application data in `.pi-desktop` under Electron’s OS application data directory (`%APPDATA%` on Windows, `~/Library/Application Support` on macOS, `$XDG_CONFIG_HOME` or `~/.config` on Linux). On upgrade, with all old app instances closed, the previous `Pi Desktop` directory is renamed if the new location does not exist. See [distribution and upgrade notes](docs/distributions.md). Native Pi data remains independent. Desktop preferences are stored in `preferences.json` in the active Electron userData directory. A valid CLI workspace overrides the remembered folder; an unavailable folder falls back to native selection. Remembering a folder does not grant project trust.

**Configure Pi, not pi-desktop.** The app uses the normal
[Pi agent configuration](https://pi.dev), including:

| Location | Purpose |
| --- | --- |
| `~/.pi/agent/auth.json` | Existing provider credentials |
| `~/.pi/agent/models.json` | Additional providers and models |
| `~/.pi/agent/settings.json` | Defaults and installed packages |
| `~/.pi/agent/extensions/` | Global extensions |
| `~/.pi/agent/skills/` | Skills |
| `~/.pi/agent/prompts/` | Prompt templates |
| `~/.pi/agent/sessions/` | Persistent conversation history |
| `<workspace>/.pi/` | Project-local resources, subject to project trust |

Use `PI_CODING_AGENT_DIR` to select an alternative Pi profile. Install
extensions using the normal Pi CLI, then restart pi-desktop. Native extensions can optionally [contribute desktop UI](docs/extensions.md). Providers
registered by extensions are discoverable when the model picker initializes
a new session. This can create an empty conversation in the sidebar.

> [!IMPORTANT]
> Pi tools and extensions run with your operating-system permissions.
> Workspace selection is session authorization, **not a filesystem sandbox**.
> Not every tool call requires confirmation. Pi's native trust store and
> global policy govern project-local resources in the current development
> version. See [project trust](docs/project-trust.md) and
> [Pi security](https://github.com/earendil-works/pi/blob/v1.10.0/packages/coding-agent/docs/security.md).
> Install only extensions you trust.
>
> A startup security warning reminds users of this access on every launch.
> Permanently hiding it requires a second confirmation and changes only the
> desktop preference, not Pi permissions. Use Help → Reset security warning
> to restore it; the Help menu also links to Pi security, settings and isolation guides.

### Customized distributions

Downstream packagers can include optional native Pi configuration and extensions without patching application source. See [the bundled resource convention](docs/distributions.md) and the [distribution template](https://github.com/tbrandenburg/pi-desktop-distribution-template). The standard pi-desktop build remains unbundled.

## Philosophy

Following the same principle as the [Pi project](https://github.com/earendil-works/pi)
it's built on: a small, deliberately-bounded feature set, made robust and
stable, beats a sprawling one that's merely "done."

- **Integrate, don't reimplement.** Pi owns providers, authentication,
  tools, extensions, sessions and the agent loop. assistant-ui owns chat,
  rendering, composer, thread list and model picker.
- **One runtime path.** A standalone Electron application, using the
  published assistant-ui Pi adapter. No parallel web or agent mode.
- **Grow by hardening, not by adding.** New surface area must be justified
  and tested against the real packaged app.
- **Keep the stack clean.** Provider- and tool-specific extensions belong
  outside the desktop application. Use Pi's standard extension system.

## Architecture

```text
assistant-ui renderer
    │  typed contextBridge / IPC
Electron main process
    │  workspace authorization + @assistant-ui/react-pi/node
Pi SDK
    └─ models, auth, tools, extensions, sessions
```

```text
src/
├── main/          Electron lifecycle, project trust, workspace authorization
├── preload/       Narrow, typed IPC transport
└── renderer/      Small React host + verbatim assistant-ui registry components
```

No custom agent runtime, renderer chat store, HTTP server or credential
manager. The renderer cannot directly import Node or Pi's Node APIs.

The copied UI components are pinned byte-for-byte to the released upstream
commit, with automated source drift and upstream release checks. See
[assistant-ui upgrades](docs/assistant-ui-upgrades.md) and [AGENTS.md](AGENTS.md).

## Scripts

| Command | Description |
| --- | --- |
| `make install` | Install locked dependencies |
| `make run` / `make stop` | Start / stop the desktop |
| `make test` | Run unit and integration tests |
| `make lint` / `make check` | Typecheck, lint, lockstep, coverage and duration checks |
| `make audit` | Production dependency audit |
| `make build` | Build renderer and main |
| `make pack` | Build unpacked production app |
| `make dist-linux` | Linux AppImage |
| `make dist-win` | Windows packaging |
| `make dist-mac` | Universal macOS DMG/ZIP |
| `make e2e-packaged` | Real packaged Playwright acceptance (Linux/Xvfb) |
| `make e2e-kilo` | Live anonymous free-model acceptance (Linux/Xvfb) |
| `make clean` | Remove build artifacts and dependencies |

Run `make help` for the full list, including launch and release targets.

<details>
<summary>Equivalent plain npm scripts</summary>

```bash
npm run check
npm test
npm run build
npm run pack
npm run dist:linux
npm run dist:mac
```

</details>

## Testing the packaged app

The project tests the actual production Electron application, not only
a browser mock or unit tests.

```bash
make check
make audit
npm run probe
make pack
make e2e-packaged  # Linux, with Xvfb
```

Mandatory CI verifies packaged startup, session isolation, persistence,
streaming, model selection (including extension-only providers), tool
confirmations and cancellation. The separate live Kilo free-model lane
checks real inference without account credentials.

See [packaged E2E](docs/packaged-e2e.md) for reproduction and screenshots.

<details>
<summary>Current limitations</summary>

- Desktop API-key setup uses native Pi credentials (local plaintext `auth.json`). OAuth, multi-field provider setup and extension-only authentication still use Pi's CLI or extension workflow. Existing desktop-only credentials from older versions are not migrated.
- Archive state is process-local in the current adapter.
- Extension-only model restoration and cold-thread catalog refresh remain
  [tracked upstream/in integration](https://github.com/tbrandenburg/pi-desktop/issues/312).
- Terminal-specific extension UI is not fully supported.
- Linux packaged behavior is continuously tested; Windows/macOS builds are
  not equivalent to full runtime acceptance on those platforms.

</details>

## Contributing

Contributions are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for
development setup and testing guidelines. Found a bug or have an idea?
[Open an issue](https://github.com/tbrandenburg/pi-desktop/issues/new/choose)
using the bug report or feature request template.

## Acknowledgments

pi-desktop is an integration of [Pi](https://pi.dev),
[assistant-ui](https://github.com/assistant-ui/assistant-ui) and
[Electron](https://www.electronjs.org/). Credit for the agent runtime and
model ecosystem goes to Pi's maintainers, and for the chat interface to
assistant-ui's maintainers. This repository adds the desktop host,
secure IPC boundary, packaging and integration tests.

## License

[MIT](LICENSE). Copied upstream components retain their upstream license.
