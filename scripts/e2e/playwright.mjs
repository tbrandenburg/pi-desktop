// Playwright controls the actual unpacked production executable. No app-only hooks.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile, copyFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";
import { startFixture } from "./provider-fixture.mjs";

const live = process.argv.includes("--kilo");
const out = resolve(process.env.E2E_OUTPUT_DIR ?? "e2e-artifacts");
const root = await mkdtemp(join(tmpdir(), "pi-desktop-e2e-"));
const dirs = Object.fromEntries(["home", "config", "cache", "data", "agent", "workspace", "other", "user-data"].map(n => [n, join(root, n)]));
const model = live ? "kilo-auto/free" : "fixture-model";
const provider = live ? "kilo-e2e" : "fixture-e2e";
const name = live ? "Kilo Auto Free" : "Fixture E2E";
const extensionProvider = "fixture-extension";
const extensionModel = "extension-only-model";
const extensionName = "Extension-only Fixture";
let fixture, app, page;
let pageErrors = [];
// Allowlist only OS launch environment; never inherit provider tokens or a real Pi profile.
const env = Object.fromEntries(["PATH", "DISPLAY", "XAUTHORITY", "LANG", "LC_ALL", "LD_LIBRARY_PATH", "SYSTEMROOT", "WINDIR", "TEMP", "TMP"].filter(k => process.env[k]).map(k => [k, process.env[k]]));
Object.assign(env, { HOME: dirs.home, USERPROFILE: dirs.home, XDG_CONFIG_HOME: dirs.config,
  XDG_CACHE_HOME: dirs.cache, XDG_DATA_HOME: dirs.data, PI_CODING_AGENT_DIR: dirs.agent,
  PI_OFFLINE: "1" });
const timeout = live ? 90000 : 20000;
const user = () => page.locator('[data-slot="aui_user-message-root"]');
const assistant = () => page.locator('[data-slot="aui_assistant-message-root"]');
const stop = () => page.locator(".aui-composer-cancel");
const composer = () => page.getByRole("textbox", { name: "Message input" });
const screenshot = async label => {
  await page.screenshot({ path: join(out, label + ".png"), animations: "disabled" });
};
const noErrors = async () => {
  assert.deepEqual(pageErrors, [], "Renderer page errors");
  assert.equal(await page.locator('[role="alert"], .aui-message-error-root').count(), 0, "Visible UI errors");
};
async function launch(workspace, restore = false) {
  pageErrors = [];
  app = await electron.launch({
    executablePath: resolve("release/linux-unpacked/pi-desktop"),
    args: [...(restore ? [] : [workspace]), "--user-data-dir=" + dirs["user-data"], "--disable-gpu"],
    // Observe Electron’s real appearance rather than Playwright’s default light emulation.
    colorScheme: null,
    chromiumSandbox: false, env, timeout: 45000,
  });
  try {
    page = await app.firstWindow({ timeout: 45000 });
  } catch (error) {
    // Diagnostic only; do not mutate Electron state or dismiss a native picker.
    console.error("Electron launch state:", await app.evaluate(({ app, BrowserWindow }) => ({
      ready: app.isReady(),
      windows: BrowserWindow.getAllWindows().length,
      argv: process.argv,
    })).catch(e => String(e)));
    throw error;
  }
  page.on("pageerror", e => pageErrors.push(e.message));
  await composer().waitFor({ state: "visible", timeout: 30000 });
  await page.locator(".pi-desktop-title").filter({ hasText: /^pi-desktop$/ }).waitFor();
  assert.equal(await page.title(), "pi-desktop");
  assert.equal(await page.locator(".pi-desktop-logo").count(), 0);
  assert.equal(await page.locator(".pi-desktop-sidebar").evaluate(el => getComputedStyle(el).width), "256px");
  assert.equal(await page.evaluate(() => window.pi.workspace()), workspace);
  assert.equal(await page.evaluate(() => typeof window.require + ":" + typeof window.process), "undefined:undefined");
}
async function expectAppearance(mode) {
  const appearance = await app.evaluate(({ nativeTheme, Menu }) => {
    const view = Menu.getApplicationMenu().items.find(item => item.label === "View");
    const items = view.submenu.items.find(item => item.label === "Appearance").submenu.items;
    return { source: nativeTheme.themeSource, dark: nativeTheme.shouldUseDarkColors,
      checked: items.filter(item => item.checked).map(item => item.label.toLowerCase()) };
  });
  assert.equal(appearance.source, mode);
  assert.deepEqual(appearance.checked, [mode]);
  if (mode !== "system") assert.equal(appearance.dark, mode === "dark");
  try {
    await page.waitForFunction(dark => document.documentElement.classList.contains("dark") === dark
      && matchMedia("(prefers-color-scheme: dark)").matches === dark
      && getComputedStyle(document.documentElement).colorScheme === (dark ? "dark" : "light"), appearance.dark);
  } catch (error) {
    console.error("Appearance mismatch:", { native: appearance, renderer: await page.evaluate(() => ({
      darkClass: document.documentElement.classList.contains("dark"),
      darkMedia: matchMedia("(prefers-color-scheme: dark)").matches,
      colorScheme: getComputedStyle(document.documentElement).colorScheme,
    })) });
    throw error;
  }
}
async function chooseAppearance(label) {
  // Invoke the real native MenuItem handler (not a renderer-only theme mock).
  await app.evaluate(({ Menu, BrowserWindow }, label) => {
    const view = Menu.getApplicationMenu().items.find(item => item.label === "View");
    const item = view.submenu.items.find(item => item.label === "Appearance").submenu.items.find(item => item.label === label);
    item.click(item, BrowserWindow.getFocusedWindow(), {});
  }, label);
  await expectAppearance(label.toLowerCase());
}
async function openApiKeySettings() {
  // Invoke the actual native File menu handler, not a renderer-only shortcut.
  await app.evaluate(({ Menu, BrowserWindow }) => {
    const file = Menu.getApplicationMenu().items.find(item => item.label === "File");
    const item = file.submenu.items.find(item => item.label === "Manage API keys…");
    item.click(item, BrowserWindow.getFocusedWindow(), {});
  });
  await page.getByRole("dialog", { name: "Manage API keys" }).waitFor();
}
async function close() {
  if (app) {
    await app.close();
    app = undefined;
    page = undefined;
  }
}
async function selectModel(selectedProvider = provider, selectedModel = model, selectedName = name) {
  await page.locator('[data-slot="model-selector-trigger"]').click();
  const choice = page.locator('[data-slot="model-selector-item"]').filter({ hasText: selectedProvider + "/" + selectedModel });
  await choice.waitFor({ timeout: 30000 });
  await choice.click();
  await page.locator('[data-slot="model-selector-trigger"]').filter({ hasText: selectedName }).waitFor({ timeout: 15000 });
}
async function send(prompt) {
  await composer().fill(prompt);
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await user().filter({ hasText: prompt }).waitFor({ timeout: 15000 });
}
async function answer(text) {
  await assistant().filter({ hasText: text }).last().waitFor({ timeout });
  await stop().waitFor({ state: "hidden", timeout });
  await noErrors();
}
async function reopen(titleText) {
  const trigger = page.locator('[data-slot="aui_thread-list-item-trigger"]').filter({ hasText: titleText });
  await trigger.waitFor({ timeout: 30000 });
  await trigger.click();
  await user().filter({ hasText: titleText }).waitFor({ timeout: 30000 });
}
try {
  await Promise.all([out, ...Object.values(dirs)].map(p => mkdir(p, { recursive: true })));
  // The native notice flow is tested separately; use an acknowledged disposable profile for chat acceptance.
  await writeFile(join(dirs["user-data"], "preferences.json"), JSON.stringify({ dismissSecurityNotice: true }));
  await writeFile(join(out, "build.txt"), "Commit: " + (process.env.GITHUB_SHA ?? "local") + "\nProvider: " + provider + "/" + model + "\n");
  if (!live) {
    fixture = await startFixture();
    await mkdir(join(dirs.agent, "extensions"));
    await writeFile(join(dirs.agent, "extensions", "menu-fixture.ts"), `export default function(pi) {
      pi.registerCommand("menu-fixture", { handler: async () => pi.setSessionName("Menu fixture executed") });
      pi.registerCommand("widget-fixture", { handler: async () => pi.setSessionName("Widget fixture executed") });
      pi.registerCommand("sidebar-fixture", { handler: async () => pi.setSessionName("Sidebar fixture executed") });
      pi.registerCommand("composer-fixture", { handler: async () => pi.setSessionName("Composer fixture executed") });
      pi.registerCommand("right-fixture", { handler: async () => pi.setSessionName("Right fixture executed") });
      pi.registerCommand("header-fixture", { handler: async () => {
        pi.events.emit("pi-desktop:status", { id: "git", text: "main · updated" });
        pi.events.emit("pi-desktop:widget", { id: "project", title: "Project status", lines: ["Build: successful"] });
        pi.events.emit("pi-desktop:menu", { command: "sidebar-fixture", label: "Retry sidebar action", locations: ["menu", "sidebar", "composer"], replace: true });
        pi.events.emit("pi-desktop:widget", { id: "context", title: "Context", lines: ["Context ready"], location: "composer",
          collapsible: true, actions: [{ label: "Widget action", command: "widget-fixture" }, { label: "Missing widget action", command: "missing" }] });
        pi.events.emit("pi-desktop:prompt", { id: "review", label: "Review changes", text: "Review the changes." });
        pi.events.emit("pi-desktop:menu", { command: "right-fixture", label: "Right action", location: "right-sidebar" });
        pi.events.emit("pi-desktop:widget", { id: "top", location: "header", lines: ["Header ready"], actions: [{ label: "Top action", command: "sidebar-fixture" }] });
        pi.events.emit("pi-desktop:widget", { id: "bottom", location: "footer", lines: ["Footer ready"], actions: [{ label: "Bottom action", command: "composer-fixture" }] });
        pi.events.emit("pi-desktop:widget", { id: "right", location: "right-sidebar", lines: ["Right ready"], actions: [{ label: "Right widget action", command: "widget-fixture" }] });
        pi.setSessionName("Header fixture executed");
      } });
      pi.registerCommand("footer-fixture", { handler: async () => {
        pi.events.emit("pi-desktop:status", { id: "git", text: null });
        pi.events.emit("pi-desktop:widget", { id: "project", lines: null });
        pi.events.emit("pi-desktop:widget", { id: "context", lines: null });
        for (const id of ["top", "bottom", "right"]) pi.events.emit("pi-desktop:widget", { id, lines: null });
        pi.events.emit("pi-desktop:menu", { command: "right-fixture", label: null });
        pi.events.emit("pi-desktop:prompt", { id: "review", text: null });
        pi.events.emit("pi-desktop:menu", { command: "sidebar-fixture", label: null });
        pi.setSessionName("Footer fixture executed");
      } });
      pi.on("session_start", () => {
        pi.events.emit("pi-desktop:menu", { label: "Test action", command: "menu-fixture", accelerator: "CmdOrCtrl+Shift+T" });
        pi.events.emit("pi-desktop:menu", { label: "Sidebar action", command: "sidebar-fixture", location: "sidebar" });
        pi.events.emit("pi-desktop:menu", { label: "Composer action", command: "composer-fixture", location: "composer" });
        pi.events.emit("pi-desktop:menu", { label: "Header action", command: "header-fixture", location: "header" });
        pi.events.emit("pi-desktop:menu", { label: "Footer action", command: "footer-fixture", location: "footer" });
        pi.events.emit("pi-desktop:status", { id: "git", text: "main · ready" });
        pi.events.emit("pi-desktop:widget", { id: "project", title: "Project status", lines: ["Build: pending"] });
      });
    }`);
    await copyFile(fileURLToPath(new URL("./proof-confirm.ts", import.meta.url)), join(dirs.agent, "extensions", "proof-confirm.ts"));
    await mkdir(join(dirs.agent, "prompts"));
    await mkdir(join(dirs.agent, "skills", "proof-skill"), { recursive: true });
    await writeFile(join(dirs.agent, "prompts", "settings.md"), "E2E_COMMAND_TEMPLATE $@\n");
    await writeFile(join(dirs.agent, "skills", "proof-skill", "SKILL.md"),
      "---\nname: proof-skill\ndescription: Synthetic command proof\n---\nE2E_COMMAND_SKILL\n");
    await writeFile(join(dirs.agent, "mcp.json"), JSON.stringify({ mcpServers: {
      proof: {
        command: process.execPath,
        args: [fileURLToPath(new URL("./mcp-fixture.mjs", import.meta.url))],
        toolExposure: { direct: "direct", deferred: "deferred" },
      },
    } }));
  }
  const baseUrl = live ? "https://ai-gateway.kilo.ai/api/v1" : fixture.url;
  if (!live) {
    // A provider installed solely through Pi extension discovery. It never
    // appears in models.json or auth.json; no shared ModelRuntime is injected.
    const registration = {
      baseUrl, api: "openai-completions", apiKey: "fixture-extension-key",
      models: [{ id: extensionModel, name: extensionName, reasoning: false,
        input: ["text"], contextWindow: 32768, maxTokens: 1024,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }],
    };
    await writeFile(join(dirs.agent, "extensions", "proof-provider.ts"),
      "export default function(pi) { pi.registerProvider(" + JSON.stringify(extensionProvider) + ", " + JSON.stringify(registration) + "); }\n");
  }
  await writeFile(join(dirs.agent, "models.json"), JSON.stringify({ providers: {
    [provider]: { baseUrl, api: "openai-completions",
      ...(!live ? { apiKey: "$PI_E2E_GATEWAY_KEY", headers: { "x-fixture-key": "$PI_E2E_GATEWAY_KEY" } } : {}),
      models: [{ id: model, name, reasoning: false, input: ["text"], contextWindow: 32768, maxTokens: 1024,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }] },
  }}));
  // Synthetic credential (or Kilo's anonymous sentinel), not an account secret.
  if (live) await writeFile(join(dirs.agent, "auth.json"), JSON.stringify({ [provider]: {
    type: "api_key", key: "anonymous",
  }}), { mode: 0o600 });
  await writeFile(join(dirs.agent, "settings.json"), JSON.stringify({
    defaultProvider: provider, defaultModel: model, defaultThinkingLevel: "off",
    retry: { enabled: false }, defaultTools: live ? [] : ["proof_confirm"],
    ...(!live ? { defaultProjectTrust: "always" } : {}),
  }));
  await launch(dirs.workspace);
  if (!live) {
    await expectAppearance("system");
    assert.equal(await app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.some(i => i.label === "Extensions")), false);
    await chooseAppearance("Light");
    await screenshot("appearance-light");
    await chooseAppearance("Dark");
    await screenshot("appearance-dark");
  }
  if (!live) {
    // Characterize the new-thread catalog without asserting the current
    // limitation as desired behavior. This evidence can improve upstream.
    const initial = await page.evaluate(() => window.pi.client.getAvailableModels());
    const availableBeforeSession = initial.some(m => m.provider === extensionProvider && m.modelId === extensionModel);
    console.log("EXTENSION_PROVIDER_NEW_THREAD_AVAILABLE", availableBeforeSession);
    await writeFile(join(out, "extension-discovery.json"), JSON.stringify({ availableBeforeSession }, null, 2) + "\n");
  }
  if (!live) {
    // The very first picker open must initialize the Pi session and expose
    // the extension-only model without requiring any chat prompt.
    await selectModel(extensionProvider, extensionModel, extensionName);
    assert.equal(await user().count(), 0, "Extension model must be selectable before the first message");
    assert.equal(await page.getByRole("button", { name: "Manage API keys" }).count(), 0);
    await screenshot("00-extension-model-before-first-message");
    await send("Show me a small Python example for reading a JSON file.");
    await answer("No third-party packages are needed.");
    assert.equal(await assistant().locator("pre").filter({ hasText: "json.load(file)" }).count(), 1);
    assert.equal(fixture.requests.at(-1).model, extensionModel);
    await screenshot("00a-extension-first-reply");
  }
  if (!live) {
    // Set up the profile after a real session already exists. The picker must
    // refresh without replacing that session, and Pi must send the custom header.
    // The composer remains the stock model picker, even before authentication.
    assert.equal(await page.getByRole("button", { name: "Manage API keys" }).count(), 0);
    await openApiKeySettings();
    const dialog = page.getByRole("dialog", { name: "Manage API keys" });
    await dialog.getByLabel("Provider", { exact: true }).selectOption(provider);
    await dialog.getByText("Not configured", { exact: true }).waitFor();
    await dialog.getByLabel("API key", { exact: true }).fill("fixture-initial-key");
    await dialog.getByRole("button", { name: "Save API key" }).click();
    await dialog.getByText("API key saved.").waitFor();
    await dialog.getByLabel("API key", { exact: true }).fill("fixture-key");
    await dialog.getByRole("button", { name: "Replace API key" }).click();
    await dialog.getByText("API key saved.").waitFor();
    await dialog.getByRole("button", { name: "Remove key" }).click();
    await dialog.getByText("Stored key removed.").waitFor();
    await dialog.getByText("Not configured", { exact: true }).waitFor();
    await dialog.getByLabel("API key", { exact: true }).fill("fixture-key");
    await dialog.getByRole("button", { name: "Save API key" }).click();
    await dialog.getByText("API key saved.").waitFor();
    // Only synthetic fixture credentials are used; the input is cleared.
    assert.equal(await dialog.getByLabel("API key", { exact: true }).inputValue(), "");
    await screenshot("00b-api-key-configured");
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    const stored = JSON.parse(await readFile(join(dirs.agent, "auth.json"), "utf8"));
    assert.equal(stored[provider].env.PI_E2E_GATEWAY_KEY, "fixture-key");
    assert.equal(await page.getByRole("button", { name: "Manage API keys" }).count(), 0);
  }
  await selectModel();
  if (!live) {
    // Remove the selected provider's real stored credential and exercise Pi's
    // own missing-key preflight. The recovery action must not send a request.
    await openApiKeySettings();
    const settings = page.getByRole("dialog", { name: "Manage API keys" });
    await settings.getByLabel("Provider", { exact: true }).selectOption(provider);
    await settings.getByRole("button", { name: "Remove key" }).click();
    await settings.getByText("Stored key removed.").waitFor();
    await settings.getByRole("button", { name: "Close", exact: true }).click();
    const before = fixture.requests.length;
    await composer().fill("E2E_MISSING_KEY");
    await page.getByRole("button", { name: "Send message", exact: true }).click();
    const notice = page.getByRole("alert").filter({ hasText: "Configure an API key to use this model." });
    await notice.waitFor({ timeout });
    await stop().waitFor({ state: "hidden", timeout });
    assert.equal(fixture.requests.length, before, "Missing credentials must be rejected before inference");
    await screenshot("00c-auth-required");
    await notice.getByRole("button", { name: "Configure API key", exact: true }).click();
    const recovery = page.getByRole("dialog", { name: "Manage API keys" });
    await recovery.getByText("Not configured", { exact: true }).waitFor();
    assert.equal(await recovery.getByLabel("Provider", { exact: true }).inputValue(), provider);
    await recovery.getByLabel("API key", { exact: true }).fill("fixture-key");
    await recovery.getByRole("button", { name: "Save API key" }).click();
    await recovery.getByText("API key saved.").waitFor();
    await recovery.getByRole("button", { name: "Close", exact: true }).click();
    await notice.waitFor({ state: "hidden" });
    assert.equal(await page.getByRole("button", { name: "Configure API key", exact: true }).count(), 0);
    await selectModel();
  }
  await screenshot("01-model-selected");
  const first = live ? "Reply with exactly KILO_E2E_OK. Do not use tools." : "E2E_STREAM";
  await send(first);
  if (!live) {
    await stop().waitFor({ state: "visible", timeout });
    await assistant().filter({ hasText: "Streaming fixture" }).waitFor({ timeout });
    assert.equal(await assistant().filter({ hasText: "Verified markdown" }).count(), 0);
    assert.equal(await app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.find(item => item.label === "File")
      .submenu.items.some(item => item.label === "Reload Thread Resources")), false, "There must be no native reload menu item");
    await screenshot("02-streaming");
    fixture.release();
    await answer("Verified markdown");
    // The text and stopped run can be observable before Markdown projection settles.
    const boldMarkdown = assistant().locator("strong").filter({ hasText: "Verified markdown" });
    await boldMarkdown.waitFor({ state: "visible", timeout });
    assert.equal(await boldMarkdown.count(), 1);
    await noErrors();
    // A rejected composer command must leave the app usable without a provider call.
    const beforeCommand = fixture.requests.length;
    await composer().fill("/quit");
    await page.getByRole("button", { name: "Send message", exact: true }).click();
    const notice = page.getByRole("alert").filter({ hasText: "Close pi-desktop to exit." })
      .filter({ has: page.getByRole("button", { name: "Dismiss", exact: true }) });
    await notice.waitFor({ timeout });
    await stop().waitFor({ state: "hidden", timeout });
    assert.equal(fixture.requests.length, beforeCommand);
    await screenshot("02-command-notice");
    await notice.getByRole("button", { name: "Dismiss", exact: true }).click();

    // Native resource commands and ordinary slash-prefixed inputs must still run.
    for (const [prompt, result] of [
      ["/settings command-argument", "TEMPLATE"],
      ["/skill:proof-skill command-argument", "SKILL"],
      ["/new/file E2E_COMMAND_PATH", "PATH"],
      ["/reload\nE2E_COMMAND_TEXT", "TEXT"],
    ]) {
      await composer().fill(prompt);
      await page.getByRole("button", { name: "Send message", exact: true }).click();
      await answer("Command " + result + " verified.");
    }
    const [activeThread] = await page.evaluate(() => window.pi.client.listThreads());
    const beforeNative = fixture.requests.length;
    const sessionFile = await page.evaluate(async id => {
      await window.pi.client.sendMessage(id, { content: "/copy command-argument" });
      await window.pi.client.sendMessage(id, { content: "/mcp reconnect proof" });
      return (await window.pi.client.getThread(id)).metadata.sessionFile;
    }, activeThread.id);
    assert.equal(fixture.requests.length, beforeNative);
    const entries = (await readFile(sessionFile, "utf8")).trim().split("\n").map(line => JSON.parse(line));
    assert(entries.some(entry => entry.customType === "proof-slash" && entry.data?.args === "command-argument"),
      "Native extension command must take precedence over a TUI-only name");

    await send("E2E_FOLLOWUP");
    await answer("Follow-up fixture verified.");
    // Real stock picker, live session runtime, actual provider request. A
    // catalog entry alone is not proof of working provider authentication.
    await selectModel(extensionProvider, extensionModel, extensionName);
    await screenshot("02a-extension-model-selected");
    await send("E2E_EXTENSION_PROVIDER_SWITCH");
    await answer("Extension-only model switch verified.");
    assert.equal(fixture.requests.at(-1).model, extensionModel);
    await screenshot("02b-extension-model-reply");
    await selectModel();
    for (const [prompt, button, result] of [
      ["E2E_DENY", "Deny", "Denial recorded."], ["E2E_APPROVE", "Allow", "Approval recorded."],
    ]) {
      await send(prompt);
      // The approval shell can mount before the asynchronous host request is projected.
      const approval = page.locator('[data-slot="tool-fallback-approval"]').filter({ hasText: /Allow fixture tool/ });
      await approval.getByText(/Proof approval\s+Allow fixture tool\?/).waitFor({ state: "visible", timeout });
      const before = fixture.requests.length;
      await screenshot("03-" + button.toLowerCase() + "-pending");
      await approval.getByRole("button", { name: button, exact: true }).click();
      await answer(result);
      assert.equal(fixture.requests.length, before + 1, "Tool result must trigger a new provider request");
      await screenshot("04-" + button.toLowerCase() + "-result");
    }
    await send("E2E_MCP_DIRECT");
    await answer("MCP direct verified.");
    await send("E2E_MCP_DEFERRED");
    await answer("MCP deferred verified.");
    await send("E2E_CANCEL");
    await assistant().filter({ hasText: "Cancellation fixture partial" }).waitFor({ timeout });
    await stop().click();
    await stop().waitFor({ state: "hidden", timeout });
    await fixture.expectCancelled();
    await screenshot("05-cancelled");
  } else {
    await answer("KILO_E2E_OK");
    await screenshot("02-live-reply");
  }
  // Capture the real persisted thread ID and title via the existing preload.
  const threads = await page.evaluate(() => window.pi.client.listThreads());
  assert.equal(threads.length, 1);
  const thread = threads[0];
  assert(thread.title, "Persisted conversation needs a title");
  const snapshot = await page.evaluate(id => window.pi.client.getThread(id), thread.id);
  assert.equal(snapshot.metadata.config.provider, provider);
  assert.equal(snapshot.metadata.config.modelId, model);
  await close();
  await launch(dirs.workspace, true);
  if (!live) {
    await expectAppearance("dark");
    await chooseAppearance("System");
  }
  await reopen(thread.title);
  await assistant().filter({ hasText: live ? "KILO_E2E_OK" : "Verified markdown" }).waitFor({ timeout });
  await screenshot("06-reopened");
  await send(live ? "Reply with exactly KILO_RESUME_OK. Do not use tools." : "E2E_RESUME");
  await answer(live ? "KILO_RESUME_OK" : "Resumed fixture verified.");
  await screenshot("07-resumed-reply");
  if (!live) {
    // Default codemode exposure must work in the real reopened desktop session.
    await send("E2E_MCP_CODEMODE");
    await answer("MCP echo verified.");
    // Real model tool call: the widget must appear while the agent is still running.
    await send("E2E_LIVE_UI_CREATE");
    const agentRight = page.getByLabel("Right sidebar widgets", { exact: true });
    await agentRight.getByText("Live build result", { exact: true }).waitFor({ timeout });
    await stop().waitFor({ state: "visible", timeout });
    await page.getByLabel("Sidebar widgets", { exact: true }).getByText("Build: pending", { exact: true }).waitFor({ timeout });
    await screenshot("07f-live-ui-running");
    fixture.releaseLiveUi();
    await answer("Live UI create verified.");
    await send("E2E_LIVE_UI_MOVE");
    await page.getByLabel("Header widgets", { exact: true }).getByText("Moved live result", { exact: true }).waitFor({ timeout });
    await agentRight.waitFor({ state: "hidden", timeout });
    await answer("Live UI move verified.");
    await send("E2E_LIVE_UI_STATUS");
    await page.getByLabel("Extension status", { exact: true }).getByText("Agent status ready", { exact: true }).waitFor({ timeout });
    await answer("Live UI status verified.");
    await send("E2E_LIVE_UI_PROMPT");
    const livePrompts = page.getByLabel("Prompt templates", { exact: true });
    await livePrompts.locator('option[value="live-ui:review"]').waitFor({ state: "attached", timeout });
    await answer("Live UI prompt verified.");
    await livePrompts.selectOption("live-ui:review", { timeout });
    await page.waitForFunction(() => document.querySelector('[aria-label="Message input"]').value === "Review this project.");
    await composer().fill("");
    await screenshot("07g-live-ui");
    await send("E2E_LIVE_UI_RESET");
    await page.getByLabel("Header widgets", { exact: true }).waitFor({ state: "hidden", timeout });
    await livePrompts.waitFor({ state: "hidden", timeout });
    await page.getByText("Agent status ready", { exact: true }).waitFor({ state: "hidden", timeout });
    await answer("Live UI reset verified.");
    await page.getByLabel("Sidebar widgets", { exact: true }).getByText("Build: pending", { exact: true }).waitFor({ timeout });
    await page.getByLabel("Extension status", { exact: true }).getByText("main · ready", { exact: true }).waitFor({ timeout });
    const beforeMenu = fixture.requests.length;
    await app.evaluate(({ Menu, BrowserWindow }) => {
      const menu = Menu.getApplicationMenu().items.find(i => i.label === "Extensions");
      const item = menu?.submenu.items.find(i => i.label === "Test action");
      if (!item?.enabled) throw new Error("Missing enabled native extension menu item");
      if (item.accelerator !== "CmdOrCtrl+Shift+T") throw new Error("Missing native extension accelerator");
      item.click(item, BrowserWindow.getFocusedWindow(), {});
    });
    await page.waitForFunction(async id => (await window.pi.client.getThread(id)).metadata.title === "Menu fixture executed", thread.id);
    assert.equal(fixture.requests.length, beforeMenu, "Menu command must not invoke a model");
    await screenshot("07a-extension-menu");
    const sidebarAction = page.getByRole("button", { name: "Sidebar action", exact: true });
    await sidebarAction.click({ timeout });
    await page.waitForFunction(async id => (await window.pi.client.getThread(id)).metadata.title === "Sidebar fixture executed", thread.id);
    await page.getByLabel("Extension actions", { exact: true }).selectOption("composer-fixture", { timeout });
    await page.waitForFunction(async id => (await window.pi.client.getThread(id)).metadata.title === "Composer fixture executed", thread.id);
    assert.equal(fixture.requests.length, beforeMenu, "Sidebar and composer commands must not invoke a model");
    await screenshot("07b-extension-actions");
    await page.getByLabel("Extension status", { exact: true }).getByText("main · ready", { exact: true }).waitFor({ timeout });
    await page.getByLabel("Sidebar widgets", { exact: true }).getByText("Build: pending", { exact: true }).waitFor({ timeout });
    assert.equal(await page.getByRole("complementary", { name: "Right sidebar", exact: true }).count(), 0);
    assert.equal(await page.getByLabel("Header widgets", { exact: true }).count(), 0);
    assert.equal(await page.getByLabel("Footer widgets", { exact: true }).count(), 0);
    await page.getByLabel("Header extension actions", { exact: true }).selectOption("header-fixture", { timeout });
    await page.waitForFunction(async id => (await window.pi.client.getThread(id)).metadata.title === "Header fixture executed", thread.id);
    await page.getByLabel("Extension status", { exact: true }).getByText("main · updated", { exact: true }).waitFor({ timeout });
    await page.getByLabel("Sidebar widgets", { exact: true }).getByText("Build: successful", { exact: true }).waitFor({ timeout });
    const right = page.getByRole("complementary", { name: "Right sidebar", exact: true });
    const rightWidget = right.getByLabel("Right sidebar widgets", { exact: true });
    const headerWidget = page.getByLabel("Header widgets", { exact: true });
    const footerWidget = page.getByLabel("Footer widgets", { exact: true });
    await rightWidget.getByText("Right ready", { exact: true }).waitFor({ timeout });
    await headerWidget.getByText("Header ready", { exact: true }).waitFor({ timeout });
    await footerWidget.getByText("Footer ready", { exact: true }).waitFor({ timeout });
    await right.getByRole("button", { name: "Right action", exact: true }).click({ timeout });
    await page.waitForFunction(async id => (await window.pi.client.getThread(id)).metadata.title === "Right fixture executed", thread.id);
    await rightWidget.getByRole("button", { name: "Right widget action", exact: true }).click({ timeout });
    await page.waitForFunction(async id => (await window.pi.client.getThread(id)).metadata.title === "Widget fixture executed", thread.id);
    await headerWidget.getByRole("button", { name: "Top action", exact: true }).click({ timeout });
    await page.waitForFunction(async id => (await window.pi.client.getThread(id)).metadata.title === "Sidebar fixture executed", thread.id);
    await footerWidget.getByRole("button", { name: "Bottom action", exact: true }).click({ timeout });
    await page.waitForFunction(async id => (await window.pi.client.getThread(id)).metadata.title === "Composer fixture executed", thread.id);
    await screenshot("07e-symmetric-extension-surfaces");
    await right.getByRole("button", { name: "Hide right sidebar", exact: true }).click({ timeout });
    await rightWidget.waitFor({ state: "hidden", timeout });
    await right.getByRole("button", { name: "Show right sidebar", exact: true }).click({ timeout });
    await rightWidget.getByText("Right ready", { exact: true }).waitFor({ timeout });
    await right.getByRole("button", { name: "Hide right sidebar", exact: true }).click({ timeout });
    const updatedAction = page.getByRole("button", { name: "Retry sidebar action", exact: true });
    await updatedAction.waitFor({ timeout });
    await page.getByLabel("Extension actions", { exact: true }).locator('option[value="sidebar-fixture"]').filter({ hasText: "Retry sidebar action" }).waitFor({ state: "attached", timeout });
    await page.getByLabel("Composer widgets", { exact: true }).getByText("Context ready", { exact: true }).waitFor({ timeout });
    assert.equal(await page.getByRole("button", { name: "Sidebar action", exact: true }).count(), 0);
    await app.evaluate(({ Menu, BrowserWindow }) => {
      const item = Menu.getApplicationMenu().items.find(i => i.label === "Extensions")?.submenu.items.find(i => i.label === "Retry sidebar action");
      if (!item?.enabled) throw new Error("Missing updated native contribution");
      item.click(item, BrowserWindow.getFocusedWindow(), {});
    });
    await page.waitForFunction(async id => (await window.pi.client.getThread(id)).metadata.title === "Sidebar fixture executed", thread.id);
    await page.getByLabel("Extension actions", { exact: true }).selectOption("composer-fixture", { timeout });
    await page.waitForFunction(async id => (await window.pi.client.getThread(id)).metadata.title === "Composer fixture executed", thread.id);
    await page.getByLabel("Extension actions", { exact: true }).selectOption("sidebar-fixture", { timeout });
    await page.waitForFunction(async id => (await window.pi.client.getThread(id)).metadata.title === "Sidebar fixture executed", thread.id);
    const prompts = page.getByLabel("Prompt templates", { exact: true });
    const input = page.getByRole("textbox", { name: "Message input" });
    await prompts.selectOption("review", { timeout });
    await page.waitForFunction(() => document.querySelector('[aria-label="Message input"]').value === "Review the changes.");
    await input.fill("Keep my draft");
    await prompts.selectOption("review", { timeout });
    await page.waitForFunction(() => document.querySelector('[aria-label="Message input"]').value === "Keep my draft\n\nReview the changes.");
    const contextWidget = page.getByLabel("Composer widgets", { exact: true }).locator("details");
    await contextWidget.locator("summary").click();
    await contextWidget.getByText("Context ready", { exact: true }).waitFor({ state: "hidden", timeout });
    await contextWidget.locator("summary").click();
    await contextWidget.getByText("Context ready", { exact: true }).waitFor({ timeout });
    assert.equal(await contextWidget.getByRole("button", { name: "Missing widget action", exact: true }).count(), 0);
    await contextWidget.getByRole("button", { name: "Widget action", exact: true }).click({ timeout });
    await page.waitForFunction(async id => (await window.pi.client.getThread(id)).metadata.title === "Widget fixture executed", thread.id);
    assert.equal(fixture.requests.length, beforeMenu, "Prompt insertion and widget commands must not invoke a model");
    await screenshot("07d-interactive-widgets");
    await input.fill("");
    await screenshot("07c-extension-surfaces");
    await page.getByLabel("Footer extension actions", { exact: true }).selectOption("footer-fixture", { timeout });
    await page.waitForFunction(async id => (await window.pi.client.getThread(id)).metadata.title === "Footer fixture executed", thread.id);
    await page.getByText("main · updated", { exact: true }).waitFor({ state: "hidden", timeout });
    await page.getByLabel("Sidebar widgets", { exact: true }).waitFor({ state: "hidden", timeout });
    await page.getByLabel("Composer widgets", { exact: true }).waitFor({ state: "hidden", timeout });
    await right.waitFor({ state: "hidden", timeout });
    await headerWidget.waitFor({ state: "hidden", timeout });
    await footerWidget.waitFor({ state: "hidden", timeout });
    await prompts.waitFor({ state: "hidden", timeout });
    await updatedAction.waitFor({ state: "hidden", timeout });
    assert.equal(await page.getByLabel("Extension actions", { exact: true }).locator('option[value="sidebar-fixture"]').count(), 0);
    assert.equal(await app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.find(i => i.label === "Extensions")?.submenu.items.some(i => i.label === "Retry sidebar action")), false);
    assert.equal(fixture.requests.length, beforeMenu, "Header and footer commands must not invoke a model");

    // Reload a persisted, trusted project session through the native menu.
    const extensionDir = join(dirs.workspace, ".pi", "extensions");
    const reloadFile = join(extensionDir, "reload-proof.ts");
    const providerFile = join(dirs.agent, "extensions", "proof-provider.ts");
    const providerSource = await readFile(providerFile, "utf8");
    await mkdir(extensionDir, { recursive: true });
    const writeReloadFixture = version => writeFile(reloadFile,
      'export default function(pi) {' +
      'pi.registerCommand("reload-proof-' + version + '", { handler: async () => { pi.setSessionName("Reload proof ' + version + ' executed"); } });' +
      'pi.on("session_start", () => {' +
      'pi.events.emit("pi-desktop:menu", { command: "reload-proof-' + version + '", label: "Reload proof ' + version + '", location: "sidebar" });' +
      'pi.events.emit("pi-desktop:widget", { id: "reload-proof", location: "header", lines: ["Reload ' + version + '"] });' +
      'pi.events.emit("pi-desktop:app", { id: "reload-app", title: "Reloaded app", location: "sidebar", html: "<h1>Native app ' + version + '</h1>" });' +
      '}); }');
    const expectNoReloadMenu = () => app.evaluate(({ Menu }) => {
      if (Menu.getApplicationMenu().items.find(item => item.label === "File").submenu.items
        .some(item => item.label === "Reload Thread Resources")) throw new Error("Unexpected native reload menu item");
    });
    const observeReload = async (trigger) => {
      // Observe real native confirmation/notifications, without opening modal
      // dialogs or sending OS notifications from the isolated CI desktop.
      await app.evaluate(({ dialog, Notification }) => {
        const showMessageBox = dialog.showMessageBox;
        const show = Notification.prototype.show;
        const isSupported = Notification.isSupported;
        const state = { completed: false, warnings: [], failure: undefined };
        globalThis.reloadObservation = { state, restore: () => {
          dialog.showMessageBox = showMessageBox;
          Notification.prototype.show = show;
          Notification.isSupported = isSupported;
          delete globalThis.reloadObservation;
        } };
        Notification.isSupported = () => true;
        Notification.prototype.show = function () {
          if (this.body === "Thread resources reloaded.") state.completed = true;
          else show.call(this);
        };
        dialog.showMessageBox = async (...args) => {
          const options = args.at(-1);
          if (options.type === "warning" && options.message === "Thread resources reloaded, but the model selection changed.") {
            state.warnings.push({ type: options.type, message: options.message, detail: options.detail });
            return { response: 0, checkboxChecked: false };
          }
          if (options.type !== "error" || options.message !== "Could not reload thread resources.") return showMessageBox.apply(dialog, args);
          state.failure = `${options.message}: ${options.detail ?? ""}`;
          return { response: 0, checkboxChecked: false };
        };
      });
      try {
        await trigger();
        return await app.evaluate(async (_, deadlineMs) => {
          const { state } = globalThis.reloadObservation;
          const deadline = Date.now() + deadlineMs;
          while (!state.completed && !state.failure) {
            if (Date.now() >= deadline) throw new Error("No native resource reload completion notification");
            await new Promise(resolve => setTimeout(resolve, 50));
          }
          if (state.failure) throw Error(state.failure);
          return state.warnings;
        }, timeout);
      } finally {
        await app.evaluate(() => globalThis.reloadObservation.restore());
      }
    };
    await expectNoReloadMenu();
    const reloadResources = () => observeReload(() => page.evaluate(id =>
      window.pi.client.sendMessage(id, { content: "/reload" }), thread.id));
    const expectSelectionWarning = (warnings, previous, current) => {
      assert.deepEqual(warnings, [{
        type: "warning",
        message: "Thread resources reloaded, but the model selection changed.",
        detail: `Previous: ${previous.provider}/${previous.modelId} (thinking: ${previous.thinkingLevel})
Current: ${current.provider}/${current.modelId} (thinking: ${current.thinkingLevel})

Check the model picker before continuing.`,
      }]);
    };
    const prior = await page.evaluate(id => window.pi.client.getThread(id), thread.id);
    assert.deepEqual(prior.metadata.config, { provider, modelId: model, thinkingLevel: "off" });
    const callsBeforeAddition = fixture.requests.length;
    await composer().fill("Unsent draft survives resource reload");
    await writeReloadFixture("first");
    assert.equal(await page.getByRole("button", { name: "Reload proof first", exact: true }).count(), 0);
    assert.deepEqual(await reloadResources(), [], "Preserved selection must not produce a warning");
    await page.getByRole("button", { name: "Reload proof first", exact: true }).waitFor({ timeout });
    await page.getByText("Reload first", { exact: true }).waitFor({ timeout });
    const reloadApp = page.locator('[data-native-app-id="reload-app"]');
    const reloadGuest = reloadApp.frameLocator('[data-slot="native-app-frame"]');
    await reloadGuest.getByText("Native app first", { exact: true }).waitFor({ timeout });
    assert.equal(await composer().inputValue(), "Unsent draft survives resource reload");
    await composer().fill("");
    const refreshed = await page.evaluate(id => window.pi.client.getThread(id), thread.id);
    // JSONL persistence omits optional undefined properties; compare the persisted wire representation.
    assert.equal(JSON.stringify(refreshed.messages), JSON.stringify(prior.messages));
    assert.deepEqual(refreshed.metadata.config, prior.metadata.config);
    assert.equal(refreshed.metadata.id, thread.id);

    // Keep an independent Pi session live with the old resources.
    const second = await page.evaluate(async () => (await window.pi.client.createThread({ title: "Independent resource session" })).metadata.id);
    assert.equal(fixture.requests.length, callsBeforeAddition, "Adding resources must never invoke a model");
    // E2E_RESUME checks for an earlier streamed reply in this thread's own history.
    await page.evaluate(id => window.pi.client.sendMessage(id, { content: "E2E_STREAM" }), second);
    // sendMessage resolves on preflight acceptance, not completion of the turn.
    await page.waitForFunction(async id => {
      const snapshot = await window.pi.client.getThread(id);
      return snapshot.metadata.status === "idle" && snapshot.messages.some(message =>
        message.role === "assistant" && JSON.stringify(message.content).includes("Verified markdown"));
    }, second, { timeout });
    assert.equal(fixture.requests.length, callsBeforeAddition + 1);
    const callsBeforeReload = fixture.requests.length;
    await page.evaluate(id => window.pi.client.sendMessage(id, { content: "/reload-proof-first" }), second);
    const availableAfterReload = await page.evaluate(id => window.pi.client.getAvailableModels({ threadId: id }), thread.id);
    assert(availableAfterReload.some(m => m.provider === extensionProvider && m.modelId === extensionModel), "Reloaded session registry retains extension providers");
    await selectModel(extensionProvider, extensionModel, extensionName);
    const extensionConfig = (await page.evaluate(id => window.pi.client.getThread(id), thread.id)).metadata.config;
    assert.deepEqual(extensionConfig, { provider: extensionProvider, modelId: extensionModel, thinkingLevel: "off" });
    const recoveryDraft = "Unsent draft survives model selection change";
    await composer().fill(recoveryDraft);
    await writeReloadFixture("second");
    const editWarnings = await reloadResources();
    const actualReloadCommands = await page.evaluate(async id =>
      (await window.pi.setMenuThread(id)).items.filter(item => item.command.startsWith("reload-proof-")).map(item => item.command), thread.id);
    console.log("RELOAD_EDIT_COMMANDS", JSON.stringify(actualReloadCommands));
    assert.deepEqual(actualReloadCommands, ["reload-proof-second"], "An edited extension must replace the old command, not reuse its cached factory");
    const afterEdit = await page.evaluate(id => window.pi.client.getThread(id), thread.id);
    console.log("RELOAD_EDIT_SELECTION", JSON.stringify({ previous: extensionConfig, current: afterEdit.metadata.config, warnings: editWarnings }));
    assert.equal(afterEdit.metadata.id, thread.id);
    assert.equal(JSON.stringify(afterEdit.messages), JSON.stringify(prior.messages));
    // Pi #8810 affects extension-registered providers on cold start. A future
    // SDK may restore this selection natively; until then the only expected
    // fallback is the configured fixture model, with the exact native warning.
    if (afterEdit.metadata.config.provider === extensionProvider) {
      assert.deepEqual(afterEdit.metadata.config, extensionConfig);
      assert.deepEqual(editWarnings, []);
      await page.locator('[data-slot="model-selector-trigger"]').filter({ hasText: extensionName }).waitFor({ timeout });
    } else {
      assert.deepEqual(afterEdit.metadata.config, prior.metadata.config);
      expectSelectionWarning(editWarnings, extensionConfig, afterEdit.metadata.config);
      await page.locator('[data-slot="model-selector-trigger"]').filter({ hasText: name }).waitFor({ timeout });
    }
    assert.equal(await composer().inputValue(), recoveryDraft);
    const editedModels = await page.evaluate(id => window.pi.client.getAvailableModels({ threadId: id }), thread.id);
    assert(editedModels.some(m => m.provider === extensionProvider && m.modelId === extensionModel),
      "The extension model must be selectable again after native startup");
    await page.getByRole("button", { name: "Reload proof second", exact: true }).waitFor({ timeout });
    assert.equal(await page.getByRole("button", { name: "Reload proof first", exact: true }).count(), 0);
    await page.getByText("Reload second", { exact: true }).waitFor({ timeout });
    await reloadGuest.getByText("Native app second", { exact: true }).waitFor({ timeout });
    await page.getByRole("button", { name: "Reload proof second", exact: true }).click();
    await page.waitForFunction(async id => (await window.pi.client.getThread(id)).metadata.title === "Reload proof second executed", thread.id);
    await page.evaluate(async id => {
      await window.pi.client.renameThread(id, "Independent before command");
      await window.pi.client.sendMessage(id, { content: "/reload-proof-first" });
    }, second);
    assert.equal((await page.evaluate(id => window.pi.client.getThread(id), second)).metadata.title, "Reload proof first executed");
    assert.equal(fixture.requests.length, callsBeforeReload, "Resource reloads and native commands must never invoke a model");
    await screenshot("07h-reload-resources");

    // Force a changed selection regardless of whether Pi #8810 has been fixed:
    // explicitly select the extension provider, then remove its implementation
    // and the edited project resource. Neither reload nor selection runs a model.
    await selectModel(extensionProvider, extensionModel, extensionName);
    assert.equal(await composer().inputValue(), recoveryDraft);
    assert.deepEqual((await page.evaluate(id => window.pi.client.getThread(id), thread.id)).metadata.config, extensionConfig);
    assert.equal(fixture.requests.length, callsBeforeReload);
    await rm(reloadFile);
    await rm(providerFile);
    const removalWarnings = await reloadResources();
    await page.getByRole("button", { name: "Reload proof second", exact: true }).waitFor({ state: "hidden", timeout });
    await page.getByText("Reload second", { exact: true }).waitFor({ state: "hidden", timeout });
    await reloadApp.waitFor({ state: "detached", timeout });
    const afterRemoval = await page.evaluate(id => window.pi.client.getThread(id), thread.id);
    assert.equal(afterRemoval.metadata.id, thread.id);
    assert.equal(JSON.stringify(afterRemoval.messages), JSON.stringify(prior.messages));
    assert.deepEqual(afterRemoval.metadata.config, prior.metadata.config);
    expectSelectionWarning(removalWarnings, extensionConfig, afterRemoval.metadata.config);
    console.log("RELOAD_REMOVE_SELECTION", JSON.stringify({ previous: extensionConfig, current: afterRemoval.metadata.config, warnings: removalWarnings }));
    await page.locator('[data-slot="model-selector-trigger"]').filter({ hasText: name }).waitFor({ timeout });
    assert.equal(await composer().inputValue(), recoveryDraft);
    const remainingModels = await page.evaluate(id => window.pi.client.getAvailableModels({ threadId: id }), thread.id);
    assert(!remainingModels.some(m => m.provider === extensionProvider && m.modelId === extensionModel),
      "Removing a provider extension must remove its model from the reloaded session");
    const independentModels = await page.evaluate(id => window.pi.client.getAvailableModels({ threadId: id }), second);
    assert(independentModels.some(m => m.provider === extensionProvider && m.modelId === extensionModel),
      "Removing a provider must not alter another live session");
    assert.equal(fixture.requests.length, callsBeforeReload);

    // Restore the provider extension. The persisted selection may become
    // available again on a future Pi; require the corresponding warning if
    // native restore changes away from the current fallback. No inference is
    // permitted until the user explicitly selects a model again.
    await writeFile(providerFile, providerSource);
    const restoredWarnings = await reloadResources();
    const afterRestore = await page.evaluate(id => window.pi.client.getThread(id), thread.id);
    assert.equal(JSON.stringify(afterRestore.messages), JSON.stringify(prior.messages));
    if (afterRestore.metadata.config.provider === extensionProvider) {
      assert.deepEqual(afterRestore.metadata.config, extensionConfig);
      expectSelectionWarning(restoredWarnings, afterRemoval.metadata.config, afterRestore.metadata.config);
    } else {
      assert.deepEqual(afterRestore.metadata.config, prior.metadata.config);
      assert.deepEqual(restoredWarnings, []);
    }
    assert.equal(await composer().inputValue(), recoveryDraft);
    assert.equal(fixture.requests.length, callsBeforeReload);
    await selectModel(extensionProvider, extensionModel, extensionName);
    assert.deepEqual((await page.evaluate(id => window.pi.client.getThread(id), thread.id)).metadata.config, extensionConfig);
    assert.equal(await composer().inputValue(), recoveryDraft);
    assert.equal(fixture.requests.length, callsBeforeReload);
    await page.evaluate(id => window.pi.client.sendMessage(id, { content: "E2E_RESUME" }), second);
    await page.waitForFunction(async id => {
      const snapshot = await window.pi.client.getThread(id);
      return snapshot.metadata.status === "idle" && snapshot.messages.some(message =>
        message.role === "assistant" && JSON.stringify(message.content).includes("Resumed fixture verified."));
    }, second, { timeout });
    assert.equal(fixture.requests.at(-1).model, model);
    await page.evaluate(id => window.pi.client.deleteThread(id), second);
    await send("E2E_RESUME_AFTER_RELOAD");
    await assistant().filter({ hasText: "Resumed fixture verified." }).nth(1).waitFor({ timeout });
    await answer("Resumed fixture verified.");
    assert.equal(fixture.requests.at(-1).model, extensionModel);
    // Actual LLM-controlled reload: an extension file remains dormant until
    // the model requests reload, and the fresh session can execute its tool.
    await selectModel();
    const beforeModelReload = await page.evaluate(id => window.pi.client.getThread(id), thread.id);
    const modelDraft = "Independent draft during model-triggered reload";
    await composer().fill(modelDraft);
    await writeReloadFixture("model");
    // Add a new tool, not just a command, to demonstrate that fresh tool
    // declarations reach the model after re-opening the session.
    const modelSource = await readFile(reloadFile, "utf8");
    await writeFile(reloadFile, modelSource.replace("export default function(pi) {", `export default function(pi) {
      pi.registerTool({ name: "reload_fixture_fresh", label: "Reloaded tool", description: "Return proof of the reloaded extension.",
        parameters: { type: "object", properties: {} }, async execute() {
          return { content: [{ type: "text", text: "fresh-reload-tool-ok" }], details: {} };
        } });`));
    const beforeModelCalls = fixture.requests.length;
    assert.equal(await page.getByRole("button", { name: "Reload proof model", exact: true }).count(), 0);
    const modelWarnings = await observeReload(async () => {
      await page.evaluate(id => window.pi.client.sendMessage(id, { content: "E2E_RELOAD_REQUEST" }), thread.id);
      const deadline = Date.now() + timeout;
      while (!fixture.requests.slice(beforeModelCalls).some(request => request.messages.at(-1)?.tool_call_id?.startsWith("reload-resources-"))) {
        assert(Date.now() < deadline, "Provider did not observe the queued reload tool result");
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      // The provider is held before the terminal response: executing reload
      // now would dispose a session that is still in its actual run.
      await stop().waitFor({ state: "visible", timeout });
      assert.equal(await page.getByRole("button", { name: "Reload proof model", exact: true }).count(), 0,
        "The queued model reload must wait for the active run to finish");
      assert.equal(await app.evaluate(() => globalThis.reloadObservation.state.completed), false);
      fixture.releaseReload();
    });
    assert.deepEqual(modelWarnings, []);
    await page.getByRole("button", { name: "Reload proof model", exact: true }).waitFor({ timeout });
    await page.getByText("Reload model", { exact: true }).waitFor({ timeout });
    await reloadGuest.getByText("Native app model", { exact: true }).waitFor({ timeout });
    const afterModelReload = await page.evaluate(id => window.pi.client.getThread(id), thread.id);
    assert.equal(afterModelReload.metadata.id, thread.id);
    assert.deepEqual(afterModelReload.metadata.config, beforeModelReload.metadata.config);
    assert.equal(JSON.stringify(afterModelReload.messages.slice(0, beforeModelReload.messages.length)), JSON.stringify(beforeModelReload.messages), "Existing history must survive model-triggered reload");
    assert.equal(await composer().inputValue(), modelDraft);
    await assistant().filter({ hasText: "Fresh reloaded tool verified." }).last().waitFor({ timeout });
    await stop().waitFor({ state: "hidden", timeout });
    assert(fixture.requests.slice(beforeModelCalls).some(request => request.tools.some(t => t.function?.name === "reload_fixture_fresh")), "Continuation must see the newly registered tool");
    assert.equal(fixture.requests.slice(beforeModelCalls).filter(request => request.messages.at(-1)?.tool_call_id?.startsWith("reload-resources-")).length, 1, "A single model request must not reload repeatedly");
    console.log("MODEL_RELOAD_E2E_OK deferred until idle, preserved existing thread, draft and selection, continued with freshly registered tool");
    console.log("RELOAD_E2E_OK trusted project resources, edit/remove, model preservation and fallback warning, explicit model recovery, preserved thread, second live session, continued chat");
  }
  await close();
  await launch(dirs.other);
  if (!live) await expectAppearance("system");
  assert.deepEqual(await page.evaluate(() => window.pi.client.listThreads()), []);
  assert.equal(await page.locator(".pi-desktop-footer").count(), 0);
  assert.equal(await page.getByLabel("Sidebar widgets", { exact: true }).count(), 0);
  assert.equal(await page.getByLabel("Header widgets", { exact: true }).count(), 0);
  assert.equal(await page.getByLabel("Footer widgets", { exact: true }).count(), 0);
  assert.equal(await page.getByRole("complementary", { name: "Right sidebar", exact: true }).count(), 0);
  assert.equal(await page.getByLabel("Header extension actions", { exact: true }).count(), 0);
  assert.equal(await page.getByLabel("Prompt templates", { exact: true }).count(), 0);
  const denied = await page.evaluate(async id => {
    try { await window.pi.client.getThread(id); return false; }
    catch (e) { return String(e).includes("Thread not in selected workspace"); }
  }, thread.id);
  assert(denied, "Foreign thread must be rejected");
  await screenshot("08-other-workspace");
  if (fixture) {
    assert.deepEqual(fixture.failures, []);
    assert(fixture.requests.length >= 7);
  }
  console.log("E2E_OK " + (live ? "real anonymous Kilo reply + restart + isolation" : "fixture auth + streaming + extension provider + markdown + tools + cancellation + restart + isolation"));
} catch (error) {
  if (page) await screenshot("failure").catch(() => {});
  // Synthetic profiles only; never export auth.json or raw provider requests.
  console.error(error);
  if (fixture?.failures.length) console.error("Fixture errors:", fixture.failures);
  process.exitCode = 1;
  // A failed assertion may leave a tool waiting for approval, which can block
  // graceful shutdown. Terminate only this test-owned Electron child after
  // collecting diagnostics; the successful path still closes normally.
  if (app) {
    app.process().kill("SIGKILL");
    app = undefined;
    page = undefined;
  }
} finally {
  try { await close(); } finally {
    await fixture?.close();
    await rm(root, { recursive: true, force: true });
  }
}
