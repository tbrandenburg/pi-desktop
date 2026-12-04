import { afterEach, beforeEach, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { seedBundledProfile } from "./bundled-profile.mjs";

let root: string;
let resources: string;
let userData: string;
let bundle: string;
let agent: string;
function put(base: string, name: string, text: string) {
  const path = join(base, name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}
const read = (base: string, name: string) => readFileSync(join(base, name), "utf8");

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "pi-bundled-profile-"));
  resources = join(root, "resources");
  userData = join(root, "user-data");
  bundle = join(resources, "pi-profile");
  agent = join(userData, "pi-agent");
  mkdirSync(resources);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

it("does nothing when no bundled profile is present", () => {
  expect(seedBundledProfile(resources, userData)).toBeUndefined();
  expect(existsSync(userData)).toBe(false);
});

it("seeds native configuration and nested extensions, not credentials or sessions", () => {
  put(bundle, "models.json", '{"providers":{}}');
  put(bundle, "settings.json", '{"defaultThinkingLevel":"off"}');
  put(bundle, "extensions/provider/index.ts", "export default () => {};");
  put(bundle, "auth.json", "not a real credential");
  put(bundle, "sessions/old.jsonl", "not a real session");
  expect(seedBundledProfile(resources, userData)).toBe(agent);
  expect(read(agent, "models.json")).toBe('{"providers":{}}');
  expect(read(agent, "settings.json")).toBe('{"defaultThinkingLevel":"off"}');
  expect(read(agent, "extensions/provider/index.ts")).toBe("export default () => {};");
  expect(existsSync(join(agent, "auth.json"))).toBe(false);
  expect(existsSync(join(agent, "sessions"))).toBe(false);
});

it("preserves existing files and seeds only missing resources across updates", () => {
  put(bundle, "models.json", "new models");
  put(bundle, "settings.json", "new settings");
  put(bundle, "extensions/provider.ts", "new extension");
  put(agent, "settings.json", "user settings");
  put(agent, "extensions/provider.ts", "user extension");
  put(agent, "auth.json", "user credential");
  expect(seedBundledProfile(resources, userData)).toBe(agent);
  expect(read(agent, "models.json")).toBe("new models");
  expect(read(agent, "settings.json")).toBe("user settings");
  expect(read(agent, "extensions/provider.ts")).toBe("user extension");
  expect(read(agent, "auth.json")).toBe("user credential");
  put(bundle, "models.json", "updated models");
  seedBundledProfile(resources, userData);
  expect(read(agent, "models.json")).toBe("new models");
});

it("rejects a conflicting directory instead of replacing existing data", () => {
  put(bundle, "extensions/provider.ts", "example");
  put(agent, "extensions", "user file");
  expect(() => seedBundledProfile(resources, userData)).toThrow("Expected directory");
  expect(read(agent, "extensions")).toBe("user file");
});
