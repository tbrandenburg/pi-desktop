# Contributing to Pi Desktop

Keep Pi Desktop a small Electron integration of Pi and assistant-ui. Follow [AGENTS.md](AGENTS.md) for the architecture and security rules.

## Development

Use Node from `.nvmrc` and npm.

```sh
npm ci
make run
```

This builds and launches Electron directly; there is no dev web server. Normal launchers keep Chromium's sandbox enabled.

## Before opening a PR

```sh
make check
make audit
npm run probe
make assistant-ui-upstream-check
npm run pack
make e2e-packaged  # Linux/Xvfb
```

`make check` includes type checking, lint, Pi lockstep, the coverage ratchet and duration guard. CI also runs the independent packaged CDP smoke and deterministic Playwright suite. See [packaged E2E](docs/packaged-e2e.md) and [assistant-ui upgrades](docs/assistant-ui-upgrades.md). Never edit copied components; compose through upstream public APIs and slots.

Preserve the Electron IPC trust boundary, isolated test profiles, and real packaged acceptance evidence. The two standalone Pi extensions have their own tests and build commands; they are not built or shipped as part of the desktop application.

Use conventional commits and focused PRs. Reference issues with `Closes #N` only when verified resolved.

[Report an issue](https://github.com/tbrandenburg/pi-desktop/issues/new/choose).
