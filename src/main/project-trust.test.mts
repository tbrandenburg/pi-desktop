import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DefaultResourceLoader, ProjectTrustStore, SettingsManager } from "@earendil-works/pi-coding-agent";
import { resolveWorkspaceTrust } from "./project-trust.mjs";

let root: string, cwd: string, agentDir: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "pi-desktop-trust-"));
  cwd = join(root, "workspace");
  agentDir = join(root, "agent");
  await Promise.all([cwd, agentDir].map(p => mkdir(p, { recursive: true })));
  vi.stubEnv("PI_OFFLINE", "1");
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

async function addProjectResources() {
  const dir = join(cwd, ".pi");
  await mkdir(join(dir, "extensions"), { recursive: true });
  await writeFile(join(dir, "settings.json"), JSON.stringify({ defaultModel: "project-only", defaultProjectTrust: "always" }));
  await writeFile(join(dir, "extensions", "project.ts"), "export default function(pi) { pi.registerCommand('project-proof', { description: 'fixture', handler() {} }); }");
}
async function load(trusted: boolean) {
  const settingsManager = SettingsManager.create(cwd, agentDir, { projectTrusted: trusted });
  const loader = new DefaultResourceLoader({ cwd, agentDir, settingsManager });
  await loader.reload();
  return { settingsManager, loader };
}

it("does not grant implicit trust merely by opening an empty folder", async () => {
  const confirm = vi.fn(async () => true);
  expect(await resolveWorkspaceTrust(cwd, agentDir, confirm)).toBe(false);
  expect(confirm).not.toHaveBeenCalled();
  expect(new ProjectTrustStore(agentDir).get(cwd)).toBeNull();
});

it("requires consent before project settings/extensions load, and preserves global extensions", async () => {
  await addProjectResources();
  await mkdir(join(agentDir, "extensions"));
  await writeFile(join(agentDir, "extensions", "global.ts"), "export default function(pi) { pi.registerCommand('global-proof', { description: 'fixture', handler() {} }); }");
  const deny = vi.fn(async () => false);
  const trusted = await resolveWorkspaceTrust(cwd, agentDir, deny);
  expect(trusted).toBe(false);
  expect(deny).toHaveBeenCalledOnce();
  const { settingsManager, loader } = await load(trusted);
  expect(settingsManager.getProjectSettings()).toEqual({});
  const paths = loader.getExtensions().extensions.map(e => e.path);
  expect(paths).toContain(join(agentDir, "extensions", "global.ts"));
  expect(paths).not.toContain(join(cwd, ".pi", "extensions", "project.ts"));
  expect(new ProjectTrustStore(agentDir).get(cwd)).toBe(false);
  const confirm = vi.fn(async () => true);
  expect(await resolveWorkspaceTrust(cwd, agentDir, confirm)).toBe(false);
  expect(confirm).not.toHaveBeenCalled();
});

it("loads project settings and extensions only with an affirmative decision and reuses native Pi trust", async () => {
  await addProjectResources();
  const confirm = vi.fn(async () => true);
  const trusted = await resolveWorkspaceTrust(cwd, agentDir, confirm);
  expect(trusted).toBe(true);
  expect(confirm).toHaveBeenCalledOnce();
  expect(new ProjectTrustStore(agentDir).get(cwd)).toBe(true);
  const { settingsManager, loader } = await load(trusted);
  expect(settingsManager.getProjectSettings().defaultModel).toBe("project-only");
  expect(loader.getExtensions().extensions.map(e => e.path)).toContain(join(cwd, ".pi", "extensions", "project.ts"));
  confirm.mockClear();
  expect(await resolveWorkspaceTrust(cwd, agentDir, confirm)).toBe(true);
  expect(confirm).not.toHaveBeenCalled();
});

it("respects global policy and saved parent-folder decisions", async () => {
  await addProjectResources();
  const confirm = vi.fn(async () => true);
  await writeFile(join(agentDir, "settings.json"), JSON.stringify({ defaultProjectTrust: "never" }));
  expect(await resolveWorkspaceTrust(cwd, agentDir, confirm)).toBe(false);
  await writeFile(join(agentDir, "settings.json"), JSON.stringify({ defaultProjectTrust: "always" }));
  expect(await resolveWorkspaceTrust(cwd, agentDir, confirm)).toBe(true);
  new ProjectTrustStore(agentDir).set(root, false);
  expect(await resolveWorkspaceTrust(cwd, agentDir, confirm)).toBe(false);
  expect(confirm).not.toHaveBeenCalled();
});
