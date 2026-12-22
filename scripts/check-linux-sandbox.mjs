import { lstatSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);

export function checkSandbox(platform, getHelper, stat = lstatSync, warn = console.warn) {
  if (platform !== "linux") return 0;

  const helper = getHelper();
  let info;
  try {
    info = stat(helper);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    warn("Electron's SUID sandbox helper is missing. If launch fails, reinstall dependencies with npm ci.");
    return 0;
  }

  if (!info.isFile()) {
    warn("Unexpected Electron sandbox helper file type. Reinstall dependencies from a trusted source.");
    return 1;
  }

  if (info.uid === 0 && (info.mode & 0o7777) === 0o4755) return 0;

  warn(
    "Electron's SUID sandbox helper is not root-owned with mode 4755:\n" +
    "  " + helper + "\n" +
    "If Electron cannot use the namespace sandbox, launch may fail. " +
    "Follow your distribution's sandbox setup guidance; only configure a trusted helper. " +
    "Chromium sandboxing remains enabled.",
  );
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = checkSandbox(process.platform, () =>
    join(dirname(require("electron")), "chrome-sandbox"),
  );
}
