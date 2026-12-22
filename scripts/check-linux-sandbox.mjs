import { statSync } from "node:fs";
import { resolve } from "node:path";

if (process.platform !== "linux") {
  process.exit(0);
}

const sandboxPath = resolve("node_modules/electron/dist/chrome-sandbox");

try {
  const sandbox = statSync(sandboxPath);
  if (sandbox.uid === 0 && (sandbox.mode & 0o7777) === 0o4755) {
    process.exit(0);
  }
} catch (error) {
  if (error.code !== "ENOENT") {
    throw error;
  }
  process.exit(0);
}

console.error(
  `Electron's Linux sandbox helper is not root-owned with mode 4755:\n` +
  `  ${sandboxPath}\n` +
  `The dev app will not start safely until its permissions are repaired. Run:\n` +
  `  sudo chown root:root "${sandboxPath}"\n` +
  `  sudo chmod 4755 "${sandboxPath}"`,
);
process.exit(1);
