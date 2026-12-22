import { lstatSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);

export function checkSandbox(platform, getHelper, stat = lstatSync, error = console.error) {
  if (platform !== "linux") return 0;

  const helper = getHelper();
  let info;
  try {
    info = stat(helper);
  } catch (cause) {
    if (cause.code !== "ENOENT") throw cause;
    error(
      "Electron's Linux sandbox helper is missing:\n" +
      "  " + helper + "\n" +
      "Reinstall dependencies with npm ci, then retry. The development launch was stopped before the build.",
    );
    return 1;
  }

  if (!info.isFile()) {
    error(
      "Unexpected Electron sandbox helper file type:\n" +
      "  " + helper + "\n" +
      "Reinstall dependencies from a trusted source. The development launch was stopped before the build.",
    );
    return 1;
  }

  if (info.uid === 0 && (info.mode & 0o7777) === 0o4755) return 0;

  error(
    "Electron's SUID sandbox helper is not root-owned with mode 4755:\n" +
    "  " + helper + "\n" +
    "The development launch was stopped before the build. Do not set the setuid bit on a helper in user-writable node_modules. " +
    "Use your distribution's supported sandbox setup or a protected, trusted Electron installation.",
  );
  return 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = checkSandbox(process.platform, () =>
    join(dirname(require("electron")), "chrome-sandbox"),
  );
}
