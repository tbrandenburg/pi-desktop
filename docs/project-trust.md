# Project resource trust

Pi Desktop uses the same Pi `trust.json` store and global `defaultProjectTrust` setting as the CLI. A stored decision for the selected workspace or its nearest parent takes precedence. If the setting is `ask` and the folder has project resources requiring trust, the desktop shows a native confirmation before opening a Pi SDK session. The default and dismissal are denial. A folder with no protected resources is not implicitly trusted. Global Pi extensions remain available.

The decision applies to all sessions in that selected workspace until restart; change a saved decision using Pi's CLI and restart the desktop. The SDK's public exports expose the store and resource check, but not the CLI's complete extension-driven `project_trust` resolver. The desktop intentionally does not implement that event or its parent-folder/session-only prompt choices.

Project trust controls resource loading, not filesystem or tool permissions. It does not sandbox Pi's tools or protect against instructions in AGENTS.md. See [Pi security documentation](https://github.com/earendil-works/pi/blob/v1.10.0/packages/coding-agent/docs/security.md).
