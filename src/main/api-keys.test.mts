import { afterEach, expect, it, vi } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { createApiKeyBridge } from "./api-keys.mjs";

const roots: string[] = [];
const provider = "desktop-auth-fixture";
const variable = "PI_DESKTOP_TEST_GATEWAY_KEY";
async function profile() {
  const root = await mkdtemp(join(tmpdir(), "pi-desktop-auth-"));
  roots.push(root);
  await writeFile(join(root, "models.json"), JSON.stringify({ providers: {
    [provider]: {
      baseUrl: "https://example.invalid/v1", api: "openai-completions",
      apiKey: "$" + variable, headers: { "x-fixture-key": "$" + variable },
      models: [{ id: "fixture-chat" }],
    },
  }}));
  return root;
}
async function registry(root: string) {
  return ModelRuntime.create({ modelsPath: join(root, "models.json"), authPath: join(root, "auth.json"), allowModelNetwork: false });
}
afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
});

it("persists, replaces and removes a native provider-scoped key without global environment values", async () => {
  vi.stubEnv(variable, undefined);
  const root = await profile(), other = await profile();
  const bridge = createApiKeyBridge(root);
  const before = await bridge.listProviderAuth();
  expect(before.find(p => p.id === provider)).toMatchObject({ configured: false, stored: false });
  await bridge.saveApiKey(provider, "synthetic-key");
  const auth = await registry(root);
  expect((await auth.getAuth(provider))?.auth).toMatchObject({ apiKey: "synthetic-key", headers: { "x-fixture-key": "synthetic-key" } });
  expect(auth.getAvailableSnapshot().some(m => m.provider === provider)).toBe(true);
  expect(process.env[variable]).toBeUndefined();
  expect((await registry(other)).hasConfiguredAuth(provider)).toBe(false);
  const status = await createApiKeyBridge(root).listProviderAuth();
  expect(status.find(p => p.id === provider)).toMatchObject({ configured: true, stored: true });
  expect(JSON.stringify(status)).not.toContain("synthetic-key");
  await bridge.saveApiKey(provider, "!synthetic$replacement");
  expect((await (await registry(root)).getAuth(provider))?.auth).toMatchObject({
    apiKey: "!synthetic$replacement", headers: { "x-fixture-key": "!synthetic$replacement" },
  });
  await bridge.removeApiKey(provider);
  expect((await registry(root)).hasConfiguredAuth(provider)).toBe(false);
  expect(JSON.parse(await readFile(join(root, "auth.json"), "utf8"))).not.toHaveProperty(provider);
});

it("preserves unrelated native credentials and refuses to replace or remove OAuth", async () => {
  const root = await profile();
  const existing = { [provider]: { type: "oauth", access: "synthetic", refresh: "synthetic", expires: Date.now() + 600000 },
    unrelated: { type: "api_key", key: "another-fixture" } };
  await writeFile(join(root, "auth.json"), JSON.stringify(existing));
  const bridge = createApiKeyBridge(root);
  await expect(bridge.saveApiKey(provider, "replacement")).rejects.toThrow("OAuth");
  await expect(bridge.removeApiKey(provider)).rejects.toThrow("OAuth");
  await expect(bridge.saveApiKey("unknown-provider", "replacement")).rejects.toThrow("Provider");
  await expect(bridge.saveApiKey(provider, "\n")).rejects.toThrow("Invalid");
  expect(JSON.parse(await readFile(join(root, "auth.json"), "utf8"))).toEqual(existing);
});

it("removing a stored key reveals ambient authentication again", async () => {
  vi.stubEnv(variable, "ambient-fixture");
  const root = await profile();
  const bridge = createApiKeyBridge(root);
  await bridge.saveApiKey(provider, "local-fixture");
  expect((await (await registry(root)).getAuth(provider))?.auth.headers).toMatchObject({ "x-fixture-key": "local-fixture" });
  await bridge.removeApiKey(provider);
  expect((await (await registry(root)).getAuth(provider))?.auth.headers).toMatchObject({ "x-fixture-key": "ambient-fixture" });
});
