# pi-desktop npm launcher

Run the official packaged Electron desktop application from a terminal:

```sh
npx pi-desktop
npx pi-desktop .
npx pi-desktop@1.2.3 # example: select a published version
npm install -g pi-desktop
```

Requires Node >=22.19.0 and a graphical desktop. The npm launcher downloads the
exact matching GitHub release on first use and verifies its size and SHA-256
against the manifest included in the npm package. Subsequent runs reuse the
user-owned versioned cache (Linux: XDG_CACHE_HOME or ~/.cache; Windows:
LOCALAPPDATA; macOS: ~/Library/Caches). The verified macOS ZIP is retained and
extracted once with the system ditto utility. As with other installed software,
the extracted app and cache must be writable only by trusted local users.
Delete old version directories after closing the application to reclaim disk
space.

Supported: Linux x64 (AppImage), Windows x64 (portable EXE), macOS Intel and
Apple Silicon (universal ZIP). Existing OS requirements and security policies
apply, including FUSE on some Linux distributions and unsigned macOS builds.
No sandbox or Gatekeeper bypass is performed. Existing Pi profiles, desktop
preferences and workspace trust behavior are unchanged. See the [main
project](https://github.com/tbrandenburg/pi-desktop) for usage and security notes.

## Maintainers

The source npm package is private and has a placeholder version. Release CI
prepares it from the root version and exact, published GitHub release metadata.
It refuses to prepare a package when any of the three expected assets is missing,
unuploaded or lacks a SHA-256 digest. The root package stays private.

Before the first tagged release, verify ownership/availability of the npm name
pi-desktop (or choose a scoped name and update this documentation and manifest).
Configure npm trusted publishing for tbrandenburg/pi-desktop, workflow
release.yml, with permission to publish. Follow the [npm trusted publishing
instructions](https://docs.npmjs.com/trusted-publishers/) for new packages.
Publication runs automatically on tagged releases after successful platform
builds. No opt-in variable or npm token is required in this repository.

The existing binary release jobs continue to run independently. The npm job
requires all three to succeed and validates their published release assets;
the package version follows the root version. It does not publish on PRs.

Run launcher tests with `node --test npm/test/*.test.cjs` from the repository
root. To prepare a disposable release checkout manually, use
`gh api repos/tbrandenburg/pi-desktop/releases/tags/vVERSION > release.json`,
then `node npm/prepare-release.cjs release.json` and `npm pack ./npm`.
Do not commit the generated manifest or modified npm package version.
