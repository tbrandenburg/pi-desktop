import { afterEach, beforeEach, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readPreferences, writePreferences } from "./preferences.mjs";

let root: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), "pi-desktop-preferences-")); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

it("returns defaults before the first launch", () => {
  expect(readPreferences(root)).toEqual({});
});

it.each(["{", "null", '{"lastWorkspace":12}', '{"lastWorkspace":""}'])("ignores invalid preferences: %s", text => {
  writeFileSync(join(root, "preferences.json"), text);
  expect(readPreferences(root)).toEqual({});
});

it("persists and replaces preferences in the given profile without leaving temporary files", () => {
  const userData = join(root, "profile");
  const first = join(root, "my workspace");
  const next = join(root, "next workspace");
  writePreferences(userData, { lastWorkspace: first });
  expect(JSON.parse(readFileSync(join(userData, "preferences.json"), "utf8"))).toEqual({ lastWorkspace: first });
  expect(readPreferences(userData)).toEqual({ lastWorkspace: first });
  writePreferences(userData, { lastWorkspace: next });
  expect(readPreferences(userData)).toEqual({ lastWorkspace: next });
  expect(readdirSync(userData)).toEqual(["preferences.json"]);
  expect(readPreferences(root)).toEqual({});
});

it("cleans up temporary files when replacement fails", () => {
  mkdirSync(join(root, "preferences.json"));
  expect(() => writePreferences(root, { lastWorkspace: root })).toThrow();
  expect(readdirSync(root)).toEqual(["preferences.json"]);
});

it.each(["system", "light", "dark"] as const)("round-trips the %s appearance preference alongside the workspace", theme => {
  writePreferences(root, { lastWorkspace: root, theme });
  expect(readPreferences(root)).toEqual({ lastWorkspace: root, theme });
});

it("ignores an unknown appearance without discarding the remembered workspace", () => {
  writeFileSync(join(root, "preferences.json"), JSON.stringify({ lastWorkspace: root, theme: "invalid" }));
  expect(readPreferences(root).lastWorkspace).toBe(root);
  expect(readPreferences(root).theme).toBeUndefined();
});

it("persists explicit security acknowledgment and reset without losing other preferences", () => {
  writePreferences(root, { lastWorkspace: root, theme: "dark", dismissSecurityNotice: true });
  expect(readPreferences(root)).toEqual({ lastWorkspace: root, theme: "dark", dismissSecurityNotice: true });
  writePreferences(root, { ...readPreferences(root), dismissSecurityNotice: false });
  expect(readPreferences(root)).toEqual({ lastWorkspace: root, theme: "dark", dismissSecurityNotice: false });
});

it("does not accept a malformed acknowledgment", () => {
  writeFileSync(join(root, "preferences.json"), JSON.stringify({ lastWorkspace: root, dismissSecurityNotice: "true" }));
  expect(readPreferences(root)).toEqual({ lastWorkspace: root });
});
