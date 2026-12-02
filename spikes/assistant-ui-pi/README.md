# Disposable assistant-ui + Pi proof

**Draft experiment, not a second product or a merge candidate as-is.** The current
application, root lockfile, release configuration, tests and permanent packaged
smoke test are untouched. This directory must be removed when its verified
integration is moved into the existing application; do not merge two UIs.

Published pins: react-pi 0.0.35, React adapter 0.15.38, Pi SDK 1.7.0 lockstep,
Electron 45.6.0. The assistant-ui release tag for both adapters resolves to
`d640d5107d1e12d90047768d2bc6ff6ffbfd0e4b`. This is a package-resolution and
runtime experiment; the isolated lockfile is generated locally/in CI, not a
production lockfile substitute. The final integration must commit its resolved
root lockfile and satisfy the existing `npm ci` and audit gates.

## Run

Use the repository's Node 24 toolchain. From this directory:

```sh
npm install --package-lock-only --ignore-scripts
npm ci
npm ls @assistant-ui/react-pi @assistant-ui/react @earendil-works/pi-coding-agent
npm run check
npm run probe
npm audit --omit=dev --audit-level=low
npm run pack
```

Launch `release/linux-unpacked/pi-desktop-assistant-ui-poc` with a fresh
`--user-data-dir`, explicitly selected scratch workspace and isolated Pi
agent directory (`PI_CODING_AGENT_DIR`). To use existing Pi authentication
for an explicitly authorized real-provider run, point Pi at the intended
config directory; do not copy credentials into test artifacts. Without
`PI_POC_WORKSPACE`, the native directory chooser selects a single workspace
for the process. Changing workspaces currently requires a relaunch.

## Boundary under test

The renderer imports only the browser-safe adapter and public assistant-ui
primitives. Main owns the Node client, Pi credentials, workspace selection and
thread-ID authorization; preload exposes named methods and an event
subscription, not arbitrary IPC or filesystem access. No server, second
session database, or custom chat state. The proof uses the public Markdown
primitive and small native controls, not a new design system. The eventual
product should use released upstream styled registry components where useful.

The singleton's cross-workspace lookup is intentional upstream behavior.
The bridge fixes workspace scope in main and validates every thread-ID operation.
This is session authorization, **not an OS sandbox for agent tools**.
Pi's built-in tools run with the app user's permissions. The existing app
already allows those tools without a universal approval policy. Extension
confirm/select/input/editor requests are displayed through the official runtime;
a policy requiring confirmation for additional tool actions is not established.

The credential-free probe uses a real Pi ModelRuntime and AgentSession with a
deterministic provider stream fixture, not a fake Pi client. It exercises
thread listing, cross-workspace lookup, streaming, a tool that blocks on
confirmation and denial, and cold recovery after supervisor disposal. It is
not proof of a real remote model, restart in a separate process, renderer
approval, cancellation in flight, or cross-platform package compatibility.

## Evidence still required

Run the new proof job and inspect its screenshot; keep the draft until
package resolution, real SDK assertions, security negative controls and
packaged startup are demonstrated. Then exercise real provider chat,
cancellation, model selection, session recovery after restart, and tool
approval in the packaged app via CDP. Check for permission bypass, incorrect
workspace association and stale subscription delivery. Do not remove the
original implementation/tests until the replacement passes those checks.
