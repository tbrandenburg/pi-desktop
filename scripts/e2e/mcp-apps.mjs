// Packaged-app acceptance for the experimental MCP Apps host. Real Pi, MCP stdio server, preload and IPC;
// only the model provider is the deterministic fixture. Run after `npm run pack`.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";
import { startFixture } from "./provider-fixture.mjs";

const out = resolve(process.env.E2E_OUTPUT_DIR ?? "e2e-artifacts");
const root = await mkdtemp(join(tmpdir(), "pi-desktop-mcp-apps-"));
const dirs = Object.fromEntries(["home", "config", "cache", "data", "agent", "workspace", "other", "locked", "user-data"].map(n => [n, join(root, n)]));
const base = Object.fromEntries(["PATH", "DISPLAY", "XAUTHORITY", "LANG", "LC_ALL", "LD_LIBRARY_PATH"].filter(k => process.env[k]).map(k => [k, process.env[k]]));
Object.assign(base, { HOME: dirs.home, XDG_CONFIG_HOME: dirs.config, XDG_CACHE_HOME: dirs.cache, XDG_DATA_HOME: dirs.data,
  PI_CODING_AGENT_DIR: dirs.agent, PI_OFFLINE: "1", PI_E2E_GATEWAY_KEY: "fixture-key" });
const timeout = 30000;
let fixture, app, page;
const errors = [];

// experimental: false (off), "render" (flag only), true (flag plus app tool-call opt-in).
async function launch(workspace, experimental) {
  errors.length = 0;
  app = await electron.launch({
    executablePath: resolve("release/linux-unpacked/pi-desktop"),
    args: [workspace, "--user-data-dir=" + dirs["user-data"], "--disable-gpu", ...(process.env.E2E_ELECTRON_ARGS?.split(" ").filter(Boolean) ?? [])],
    colorScheme: null, chromiumSandbox: false, timeout: 45000,
    env: { ...base, ...(experimental ? { PI_DESKTOP_EXPERIMENTAL_MCP_APPS: "1" } : {}), ...(experimental === true ? { PI_DESKTOP_EXPERIMENTAL_MCP_APP_TOOL_CALLS: "1" } : {}) },
  });
  page = await app.firstWindow({ timeout: 45000 });
  page.on("pageerror", e => errors.push(e.message));
  // Headless Ozone (local runs without Xvfb) opens a zero-sized window.
  if (process.env.E2E_ELECTRON_ARGS) await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1100, 760));
  await page.getByRole("textbox", { name: "Message input" }).waitFor({ timeout });
}
const close = async () => { if (app) { await app.close(); app = undefined; } };
const shot = label => page.screenshot({ path: join(out, "mcp-apps-" + label + ".png"), animations: "disabled" });
const mainFetch = url => app.evaluate(async ({ net }, target) => {
  const response = await net.fetch(target).catch(error => ({ status: 0, headers: new Headers(), error: String(error) }));
  return { status: response.status, csp: response.headers.get("content-security-policy") };
}, url);
const guestFrame = () => page.frames().find(frame => frame.url().startsWith("pi-desktop-app://"));
const released = async url => {
  for (const deadline = Date.now() + 10000; Date.now() < deadline; await new Promise(done => setTimeout(done, 50)))
    if ((await mainFetch(url)).status === 404) return;
  assert.fail("Frame lease not released");
};
const rejects = (promise, pattern) => promise.then(() => assert.fail("Expected rejection " + pattern), error => assert.match(String(error), pattern));
async function openConversation(text) {
  // Untitled threads share a label, so find the conversation by its user message.
  const triggers = page.locator('[data-slot="aui_thread-list-item-trigger"]');
  for (let i = 0, found = false; i < await triggers.count() && !found; i++) {
    await triggers.nth(i).click();
    found = await page.locator('[data-slot="aui_user-message-root"]').filter({ hasText: text })
      .waitFor({ timeout: 5000 }).then(() => true, () => false);
  }
}
async function prompt(text, answer) {
  await page.getByRole("textbox", { name: "Message input" }).fill(text);
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await page.locator('[data-slot="aui_assistant-message-root"]').filter({ hasText: answer }).last().waitFor({ timeout });
  await page.locator(".aui-composer-cancel").waitFor({ state: "hidden", timeout });
}

try {
  await Promise.all([out, ...Object.values(dirs)].map(p => mkdir(p, { recursive: true })));
  await writeFile(join(dirs["user-data"], "preferences.json"), JSON.stringify({ dismissSecurityNotice: true }));
  fixture = await startFixture();
  const audit = join(root, "tool-calls.log");
  await writeFile(join(dirs.agent, "mcp.json"), JSON.stringify({ mcpServers: { appdemo: {
    command: process.execPath, args: [fileURLToPath(new URL("./mcp-apps-fixture.mjs", import.meta.url)), audit],
    toolExposure: { show: "direct", broken: "direct" },
  } } }));
  await writeFile(join(dirs.agent, "models.json"), JSON.stringify({ providers: { app: {
    baseUrl: fixture.url, api: "openai-completions", apiKey: "$PI_E2E_GATEWAY_KEY", headers: { "x-fixture-key": "$PI_E2E_GATEWAY_KEY" },
    models: [{ id: "fixture-model", name: "Fixture E2E", reasoning: false, input: ["text"], contextWindow: 32768, maxTokens: 1024,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }] } } }));
  await writeFile(join(dirs.agent, "settings.json"), JSON.stringify({ defaultProvider: "app", defaultModel: "fixture-model",
    defaultThinkingLevel: "off", retry: { enabled: false } }));

  // Feature off: no negotiation, no bridge, no frame; the server degrades to a plain tool and the stock card remains.
  await launch(dirs.other, false);
  assert.equal(await page.evaluate(() => "mcpApps" in window.pi), false);
  await prompt("E2E_MCP_APP", "MCP app no verified.");
  assert.equal(await page.locator('[data-slot="mcp-app-frame"]').count(), 0);
  assert.equal(await page.getByText("1 tool call").count(), 1);
  assert.equal((await mainFetch("pi-desktop-app://off/")).status, 404, "Flag off: the shared scheme serves no MCP frame");
  await close();

  // Flag on, app tool-call opt-in off: the app renders with its input and result, but guest calls are denied and never reach the server.
  await rm(audit, { force: true });
  await launch(dirs.locked, "render");
  await prompt("E2E_MCP_APP", "MCP app yes verified.");
  const denied = page.locator('[data-slot="mcp-app-frame"]');
  await denied.waitFor({ timeout });
  await page.waitForFunction(() => document.querySelector('[data-slot="mcp-app-frame"]')?.getAttribute("src")?.startsWith("pi-desktop-app://"), undefined, { timeout });
  await shot("calls-disabled");
  const lockedGuest = guestFrame();
  assert(lockedGuest, "Guest frame must render with app tool calls disabled");
  await lockedGuest.locator("#structured").filter({ hasText: "structured:APP_ONLY_SECRET_7f3a;meta:undefined" }).waitFor({ timeout });
  const callsBefore = (await readFile(audit, "utf8")).split("\n").filter(Boolean);
  assert.deepEqual(callsBefore, ["show"], "Only the model's own call reached the server");
  await lockedGuest.locator("#bump").click();
  await lockedGuest.locator("#out").filter({ hasText: /^denied:Tool not available$/ }).waitFor({ timeout });
  const [lockedThread] = await page.evaluate(() => window.pi.client.listThreads());
  await rejects(page.evaluate(([id, url]) => window.pi.mcpApps.callTool(id, "unused", url, "bump", {}), [lockedThread.id, await denied.getAttribute("src")]), /app tool calls are disabled/);
  assert.deepEqual((await readFile(audit, "utf8")).split("\n").filter(Boolean), callsBefore, "A denied app call must not reach the server");
  await close();
  await rm(audit);

  // Feature on, app tool calls opted in.
  await launch(dirs.workspace, true);
  await prompt("E2E_MCP_APP", "MCP app yes verified.");
  const iframe = page.locator('[data-slot="mcp-app-frame"]');
  await iframe.waitFor({ timeout });
  assert.equal(await iframe.getAttribute("sandbox"), "allow-scripts");
  await shot("inline-app");
  const guest = guestFrame();
  assert(guest, "Guest frame must be served from the isolated scheme");
  assert.equal(await page.getByText("1 tool call").count(), 1, "Stock tool card stays beside the app");

  const result = guest.locator("#structured");
  await result.filter({ hasText: "structured:APP_ONLY_SECRET_7f3a;meta:undefined" }).waitFor({ timeout });
  await guest.locator("#bump").click();
  await guest.locator("#out").filter({ hasText: /^mcp-app-bump-1$/ }).waitFor({ timeout });
  await guest.locator("#bump").click();
  await guest.locator("#out").filter({ hasText: /^mcp-app-bump-2$/ }).waitFor({ timeout });
  await guest.locator("#forbidden").click();
  await guest.locator("#out").filter({ hasText: /^denied:Tool not available$/ }).waitFor({ timeout });
  assert.equal(await guest.locator("#probe").innerText(), "pi=undefined;require=undefined;process=undefined;origin=null;parent=blocked");
  await shot("interaction");

  const leaseUrl = await iframe.getAttribute("src");
  // Narrow bridge: unauthorized, cross-thread and malformed requests are rejected with explicit errors.
  const [thread] = await page.evaluate(() => window.pi.client.listThreads());
  const callId = await page.evaluate(async id => {
    const snapshot = await window.pi.client.getThread(id);
    return JSON.stringify(snapshot).match(/mcp-app-\d+/)[0];
  }, thread.id);
  const bridge = (method, ...args) => page.evaluate(([m, a]) => window.pi.mcpApps[m](...a), [method, args]);
  await rejects(bridge("callTool", thread.id, callId, leaseUrl, "model_only", {}), /not available to apps/);
  await rejects(bridge("callTool", thread.id, callId, leaseUrl, "not_a_tool", {}), /not available to apps/);
  await rejects(bridge("callTool", thread.id, callId, leaseUrl, "show", {}), /not available to apps/); // implicit visibility is refused
  await rejects(bridge("callTool", thread.id, "unknown-call", leaseUrl, "bump", {}), /not available to apps/);
  await rejects(bridge("loadResource", thread.id, callId, "ui://appdemo/other"), /not announced/);
  await rejects(bridge("loadResource", thread.id, callId, "file:///etc/passwd"), /ui:\/\//);
  const created = await page.evaluate(() => window.pi.client.createThread());
  await rejects(bridge("callTool", created.metadata.id, callId, leaseUrl, "bump", {}), /No MCP app for this thread/);
  await rejects(bridge("describe", "not-a-thread", callId), /Thread not in selected workspace/);

  // Restrictive isolation and teardown on thread switch.
  const url = await iframe.getAttribute("src");
  const served = await mainFetch(url);
  assert.equal(served.status, 200);
  assert.match(served.csp, /sandbox allow-scripts/);
  assert.match(served.csp, /connect-src 'none'/);
  assert.match(await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute("content"), /frame-src pi-desktop-app:;/);
  // Guest self-navigation is denied by the host and revokes the document's lease.
  await guest.evaluate(() => { location.href = "https://example.invalid/"; });
  await released(url);
  assert(page.frames().every(frame => !frame.url().includes("example.invalid")), "Guest must not reach another origin");

  await page.getByRole("button", { name: "New Thread" }).click();
  await iframe.waitFor({ state: "detached", timeout });
  assert.equal((await mainFetch(url)).status, 404, "Main must drop the frame when the thread is left");
  await openConversation("E2E_MCP_APP");
  await iframe.waitFor({ timeout });
  const reopened = await iframe.getAttribute("src");
  assert.notEqual(reopened, url);

  // A failing app resource falls back to the stock tool card.
  await prompt("E2E_MCP_APP_BROKEN", "MCP app yes:broken verified.");
  await page.locator('[data-slot="mcp-app-error"]').waitFor({ timeout });
  assert.equal(await page.getByText("1 tool call").count(), 2, "Stock tool cards remain when the app fails");

  // A renderer reload drops frames only: the live session keeps its links, so visibility and apps still work.
  const beforeReload = await iframe.first().getAttribute("src");
  await page.reload();
  await page.getByRole("textbox", { name: "Message input" }).waitFor({ timeout });
  assert.equal((await mainFetch(beforeReload)).status, 404, "Reload must drop the old frames");
  await openConversation("E2E_MCP_APP");
  await prompt("E2E_MCP_APP_HIDDEN", "Hidden tool blocked.");
  assert.equal((await mainFetch(beforeReload)).status, 404, "Stale state must not be recreated");
  const frames = () => page.frames().filter(frame => frame.url().startsWith("pi-desktop-app://"));
  const before = frames().length;
  await prompt("E2E_MCP_APP again", "MCP app yes verified.");
  await page.waitForFunction(count => document.querySelectorAll('[data-slot="mcp-app-frame"]').length > count, before, { timeout });
  const fresh = frames().at(-1);
  await fresh.locator("#bump").click();
  await fresh.locator("#out").filter({ hasText: /^mcp-app-bump-3$/ }).waitFor({ timeout });
  await shot("after-reload");

  // Deleting a thread clears its main-side app state.
  const live = await iframe.last().getAttribute("src");
  assert.equal((await mainFetch(live)).status, 200);
  await page.evaluate(id => window.pi.client.deleteThread(id), thread.id);
  assert.equal((await mainFetch(live)).status, 404, "Thread deletion must drop its frames");
  await shot("after-delete");
  assert.deepEqual(errors, []);
  assert.deepEqual(fixture.failures, []);
  await close();

  // Another workspace cannot reach the thread's app state.
  await launch(dirs.other, true);
  await rejects(bridge("describe", thread.id, callId), /Thread not in selected workspace/);
  await close();
  console.log("MCP_APPS_E2E_OK");
} catch (error) {
  if (page) await shot("failure").catch(() => {});
  console.error(error);
  console.error("Provider requests:", fixture?.requests.length, "Page text:", await page?.locator("body").innerText().catch(() => ""));
  if (fixture?.failures.length) console.error("Fixture errors:", fixture.failures);
  process.exitCode = 1;
} finally {
  try { await close(); } finally {
    await fixture?.close();
    if (process.env.E2E_KEEP) console.error("Kept", root); else await rm(root, { recursive: true, force: true });
  }
}
