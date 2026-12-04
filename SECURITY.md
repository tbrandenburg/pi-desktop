# Security Policy

Pi Desktop is a young, actively-developed project. There is no formal bug
bounty program.

## Reporting a vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities
(e.g. credential leakage, sandbox escape, path traversal, RCE via a
malicious model/tool response).

Instead, report it privately via [GitHub Security Advisories](https://github.com/tbrandenburg/pi-desktop/security/advisories/new)
for this repository. If that's not available, contact the maintainer
directly through their GitHub profile.

Include:
- Steps to reproduce
- Affected version (from the app or the release/AppImage filename)
- Impact assessment (what an attacker could do)

## Scope

Relevant areas given this app's architecture (see `AGENTS.md`):
- Renderer ⇄ main process IPC boundary (`src/preload`)
- Workspace and session authorization (`src/main/workspace-client.mts`) and native project trust (`src/main/project-trust.mts`, `src/main/index.mts`)
- Pi SDK integration, including native credentials, extensions and agent tools (see [project trust](docs/project-trust.md))

## Response

This is currently a single-maintainer project. Expect an initial response
within a few days, not guaranteed SLAs. Confirmed vulnerabilities will be
fixed and disclosed via the release notes once a patch is available.
