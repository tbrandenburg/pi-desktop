# Customized distributions

Pi Desktop itself ships no provider-specific extensions. A downstream packager can supply optional native Pi resources using electron-builder's `extraResources` to place files under `process.resourcesPath/pi-profile`:

```text
resources/pi-profile/
  models.json
  settings.json
  extensions/
```

All three entries are optional. On packaged startup, before importing Pi, the host seeds missing files into `<Electron userData>/pi-agent` and sets the native `PI_CODING_AGENT_DIR` for that process. Use a unique packaged application name (including the package metadata productName) for each distribution so Electron's per-app userData path is distinct. An explicit nonempty `PI_CODING_AGENT_DIR` bypasses initialization entirely; an ordinary build without the directory retains normal Pi profile discovery. Development launches do not seed bundled resources.

Existing files are never replaced, including after an upgrade. Adding new files is supported; migrating or updating existing files is an explicit user/admin operation. The bundle is read-only at runtime. Top-level credentials and sessions are not copied; never package secrets in any resource. Extensions are trusted distribution code and run with normal OS permissions through Pi's native discovery, not a separate loader. Project trust, IPC authorization and the Electron sandbox remain unchanged. Configuration does not enforce enterprise model restrictions.

See [pi-desktop-distribution-template](https://github.com/tbrandenburg/pi-desktop-distribution-template) for a downstream build example.
