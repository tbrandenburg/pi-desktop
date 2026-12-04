import { constants, copyFileSync, lstatSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";

// A distribution ships defaults, not a mutable profile or a credential store.
function ensureDirectory(path: string) {
  const existing = lstatSync(path, { throwIfNoEntry: false });
  if (existing && !existing.isDirectory()) throw Error("Expected directory: " + path);
  mkdirSync(path, { recursive: true, mode: 0o700 });
}

function copyMissing(source: string, target: string) {
  const info = lstatSync(source, { throwIfNoEntry: false });
  if (!info) return;
  if (info.isDirectory()) {
    ensureDirectory(target);
    for (const name of readdirSync(source)) copyMissing(join(source, name), join(target, name));
  } else if (info.isFile()) {
    // Exclusive create also protects existing files during concurrent launches.
    try { copyFileSync(source, target, constants.COPYFILE_EXCL); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
  } else {
    throw Error("Unsupported bundled resource: " + source);
  }
}

// Called only by the packaged host when PI_CODING_AGENT_DIR is not set.
// The absence of pi-profile must not create or change any local profile.
export function seedBundledProfile(resourcesPath: string, userData: string): string | undefined {
  const bundle = join(resourcesPath, "pi-profile");
  const info = lstatSync(bundle, { throwIfNoEntry: false });
  if (!info) return;
  if (!info.isDirectory()) throw Error("Expected bundled pi-profile directory");
  const agentDir = join(userData, "pi-agent");
  ensureDirectory(agentDir);
  for (const name of ["models.json", "settings.json", "extensions"]) {
    copyMissing(join(bundle, name), join(agentDir, name));
  }
  return agentDir;
}
