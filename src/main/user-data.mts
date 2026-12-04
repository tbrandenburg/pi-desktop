import type { App } from "electron";
import { existsSync, mkdirSync, renameSync } from "node:fs";
import { join } from "node:path";

// Set the path before Electron becomes ready; leave downstream distributions,
// development launches and explicit profile overrides alone.
export function configureUserData(app: Pick<App, "isPackaged" | "getName" | "getPath" | "setPath"> & { commandLine: Pick<App["commandLine"], "hasSwitch"> }) {
  if (!app.isPackaged || app.getName() !== "pi-desktop" || app.commandLine.hasSwitch("user-data-dir")) return;
  const parent = app.getPath("appData");
  const target = join(parent, ".pi-desktop");
  const previous = join(parent, "Pi Desktop");
  if (!existsSync(target) && existsSync(previous)) renameSync(previous, target);
  mkdirSync(target, { recursive: true });
  app.setPath("userData", target);
}
