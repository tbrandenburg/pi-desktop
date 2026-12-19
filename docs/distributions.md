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

## Build-time branding

Use electron-builder's `productName` and `extraMetadata.productName` consistently.
The window title and visible header use Electron's application name; no additional
name setting is necessary. For application icon branding, replace
`assets/icon.png` in the disposable upstream checkout with a square PNG
(1024×1024 recommended, at least 512×512). Electron-builder generates the
platform icons for Windows, Linux and macOS from that single image. If omitted,
the upstream PNG remains the default. No separate ICO or ICNS is needed.

Before `npm run build` in the disposable upstream checkout, optionally stage:

- `src/renderer/branding/logo.png` — a local PNG displayed next to the application name (omitted when absent).
- `src/renderer/branding/styles.css` — trusted distribution CSS loaded after the standard styles. The official file is empty.

For example:

```css
:root {
  --primary: #005691;
  --primary-foreground: #ffffff;
  --desktop-sidebar-width: 280px;
  --radius: 0.375rem;
}
.dark {
  --primary: #56b5eb;
  --primary-foreground: #101010;
}
.pi-desktop-header { border-bottom-width: 2px; }
```

The desktop-owned styling hooks are `.pi-desktop-root`, `.pi-desktop-header`,
`.pi-desktop-title`, `.pi-desktop-logo`, `.pi-desktop-sidebar` and
`.pi-desktop-main`. Sidebar width defaults to 16rem. Upstream theme variables
(such as `--primary`, `--radius`, `--font-inter`) are available, but internal
assistant-ui selectors are not a desktop compatibility contract.

Keep branding assets local and build-time only. Review CSS and assets as trusted
distribution source, preserve visible controls, and check light and dark modes.
There is no runtime stylesheet loader, custom React plugin API, new resource
schema, or change to the renderer's CSP. Effective supported CSS variables are
also projected into native graphical apps using the official MCP Apps host
style vocabulary. A distribution can optionally ship a trusted native Pi
extension contributing validated session-specific design tokens (see
[Design system contributions](extensions.md#design-system-contributions)).
Runtime overrides are limited to that selected session; removal restores the
build-time cascade. Light/dark remains controlled by the user. The official build retains its existing
appearance.

## Desktop data directory and upgrades

Official packaged builds (`app.getName() === 'pi-desktop'`) use `.pi-desktop` under Electron's `appData` directory. Custom application names, development launches and explicit `--user-data-dir` overrides retain their existing Electron path resolution. Do not reuse the official application name for a customized distribution.

Before first launch after upgrading, close any running older version. If `.pi-desktop` does not yet exist, the host renames the old `Pi Desktop` directory in the same parent directory, preserving its contents (including any bundled Pi profile). If both directories already exist, neither is merged or deleted: the new location is used. Back up both and reconcile them manually with the application closed. An error moving the old directory fails startup rather than silently opening a fresh profile. If an older installation used a different custom or explicit data path, continue to use that path or migrate it explicitly after backing up. Native Pi's default profile and an explicit `PI_CODING_AGENT_DIR` are not moved.

### Optional control styling

`src/shared/control-baseline.css` is shared by the desktop's own dropdowns/scrollbars and opt-in HTML apps. A downstream distribution can stage a reviewed replacement before build and packaging if its design system requires different control geometry. The same file is packaged as `resources/design/controls.css` for native extensions to bundle inline; keep the token names and opt-in selector stable. No runtime host CSS loader or new privileges are introduced. Standard distribution CSS and validated runtime tokens continue to govern colors and radii.
