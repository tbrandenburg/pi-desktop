import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { configureUserData } from "./user-data.mjs";

let root: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), "pi-desktop-data-")); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

function host(name = "pi-desktop", isPackaged = true, explicit = false) {
  return {
    isPackaged,
    getName: () => name,
    commandLine: { hasSwitch: (name: string) => explicit && name === "user-data-dir" },
    getPath: vi.fn(() => root),
    setPath: vi.fn(),
  };
}

it("creates the official data directory before setting the Electron path", () => {
  const app = host();
  configureUserData(app);
  expect(existsSync(join(root, ".pi-desktop"))).toBe(true);
  expect(app.getPath).toHaveBeenCalledWith("appData");
  expect(app.setPath).toHaveBeenCalledWith("userData", join(root, ".pi-desktop"));
});

it("moves the previous profile intact when the new path does not exist", () => {
  const previous = join(root, "Pi Desktop");
  mkdirSync(join(previous, "pi-agent"), { recursive: true });
  writeFileSync(join(previous, "pi-agent", "settings.json"), '{"example":true}');
  const app = host();
  configureUserData(app);
  expect(existsSync(previous)).toBe(false);
  expect(readFileSync(join(root, ".pi-desktop", "pi-agent", "settings.json"), "utf8")).toBe('{"example":true}');
  expect(app.setPath).toHaveBeenCalledWith("userData", join(root, ".pi-desktop"));
});

it("does not overwrite or merge existing profiles", () => {
  const previous = join(root, "Pi Desktop");
  const target = join(root, ".pi-desktop");
  mkdirSync(previous);
  mkdirSync(target);
  writeFileSync(join(previous, "sentinel"), "old");
  writeFileSync(join(target, "sentinel"), "new");
  configureUserData(host());
  expect(readFileSync(join(previous, "sentinel"), "utf8")).toBe("old");
  expect(readFileSync(join(target, "sentinel"), "utf8")).toBe("new");
});

it.each([
  ["custom distribution", "custom-pi", true, false],
  ["development", "pi-desktop", false, false],
  ["explicit override", "pi-desktop", true, true],
] as const)("preserves the Electron path for %s", (_label, name, packaged, explicit) => {
  const app = host(name, packaged, explicit);
  configureUserData(app);
  expect(app.setPath).not.toHaveBeenCalled();
  expect(app.getPath).not.toHaveBeenCalled();
  expect(existsSync(join(root, ".pi-desktop"))).toBe(false);
});
