# Customized distributions

pi-desktop itself ships no provider-specific extensions. A downstream packager can supply optional native Pi resources using electron-builder's `extraResources` to place files under `process.resourcesPath/pi-profile`:

```text
resources/pi-profile/
  models.json
  settings.json
  extensions/
```

All three entries are optional. On packaged startup, before importing Pi, the host seeds missing files into `<Electron userData>/pi-agent` and sets the native `PI_CODING_AGENT_DIR` for that process. Use a unique packaged application name (including the package metadata productName) for each distribution so Electron's per-app userData path is distinct. An explicit nonempty `PI_CODING_AGENT_DIR` bypasses initialization entirely; an ordinary build without the directory retains normal Pi profile discovery. Development launches do not seed bundled resources.

Existing files are never replaced, including after an upgrade. Adding new files is supported; migrating or updating existing files is an explicit user/admin operation. The bundle is read-only at runtime. Top-level credentials and sessions are not copied; never package secrets in any resource. Extensions are trusted distribution code and run with normal OS permissions through Pi's native discovery, not a separate loader. Project trust, IPC authorization and the Electron sandbox remain unchanged. Configuration does not enforce enterprise model restrictions.

See [pi-desktop-distribution-template](https://github.com/tbrandenburg/pi-desktop-distribution-template) for a downstream build example.

## Desktop data directory and upgrades

Official packaged builds (`app.getName() === 'pi-desktop'`) use `.pi-desktop` under Electron's `appData` directory. Custom application names, development launches and explicit `--user-data-dir` overrides retain their existing Electron path resolution. Do not reuse the official application name for a customized distribution.

Before first launch after upgrading, close any running older version. If `.pi-desktop` does not yet exist, the host renames the old `Pi Desktop` directory in the same parent directory, preserving its contents (including any bundled Pi profile). If both directories already exist, neither is merged or deleted: the new location is used. Back up both and reconcile them manually with the application closed. An error moving the old directory fails startup rather than silently opening a fresh profile. If an older installation used a different custom or explicit data path, continue to use that path or migrate it explicitly after backing up. Native Pi's default profile and an explicit `PI_CODING_AGENT_DIR` are not moved.
