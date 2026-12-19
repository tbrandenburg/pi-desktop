// Native sidebar app (#360) and experimental inline MCP app (#358) in ONE live packaged session.
// Real Pi, extension loader, MCP stdio server, preload and IPC; only the model provider is the fixture.
// Fixtures are installed into a disposable profile after packaging and never bundled.
import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { _electron as electron } from "playwright";
import { startFixture } from "./provider-fixture.mjs";
const { listPackage, extractFile } = createRequire(import.meta.url)("@electron/asar");

const out = resolve(process.env.E2E_OUTPUT_DIR ?? "e2e-artifacts", "coexistence");
const root = await mkdtemp(join(tmpdir(), "pi-desktop-coexistence-"));
const dirs = Object.fromEntries(["home", "config", "cache", "data", "agent", "workspace", "user-data"].map(n => [n, join(root, n)]));
const env = Object.fromEntries(["PATH", "DISPLAY", "XAUTHORITY", "LANG", "LC_ALL", "LD_LIBRARY_PATH"].filter(k => process.env[k]).map(k => [k, process.env[k]]));
Object.assign(env, { HOME: dirs.home, XDG_CONFIG_HOME: dirs.config, XDG_CACHE_HOME: dirs.cache, XDG_DATA_HOME: dirs.data,
  PI_CODING_AGENT_DIR: dirs.agent, PI_OFFLINE: "1", PI_E2E_GATEWAY_KEY: "fixture-key", PI_DESKTOP_EXPERIMENTAL_MCP_APPS: "1", PI_DESKTOP_EXPERIMENTAL_MCP_APP_TOOL_CALLS: "1" });
const timeout = 30000;
const lazyChunk = /(?:^|[\\/])(?:native-app|mcp-app-frame|guest-frame)-[^/]+\.js(?:$|\?)/;
const errors = [];
let fixture, app, page;

const shot = name => page.screenshot({ path: join(out, name + ".png"), animations: "disabled" });
const nativeFrame = page_ => page_.locator('[data-slot="native-app-frame"]');
const mcpFrame = page_ => page_.locator('[data-slot="mcp-app-frame"]');
const guestOf = async locator => (await (await locator.elementHandle({ timeout })).contentFrame());
const lease = url => app.evaluate(async ({ net }, target) => (await net.fetch(target)).status, url);
const released = async url => {
  for (const deadline = Date.now() + 10000; Date.now() < deadline; await new Promise(done => setTimeout(done, 50)))
    if (await lease(url) === 404) return;
  assert.fail("Lease not released: " + url);
};
const requested = [];
const eagerChunks = () => page.evaluate(source => [...document.querySelectorAll("script[src], link[href]")]
  .map(el => el.getAttribute("src") ?? el.getAttribute("href")).filter(url => new RegExp(source).test(url)), lazyChunk.source);
const loadedLazy = () => [...requested];
const prompt = async (text, answer) => {
  await page.getByRole("textbox", { name: "Message input" }).fill(text);
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  if (answer) await page.locator('[data-slot="aui_assistant-message-root"]').filter({ hasText: answer }).last().waitFor({ timeout });
};
const idle = () => page.locator(".aui-composer-cancel").waitFor({ state: "hidden", timeout });
const open = async text => {
  const triggers = page.locator('[data-slot="aui_thread-list-item-trigger"]');
  for (let i = 0; i < await triggers.count(); i++) {
    await triggers.nth(i).click();
    if (await page.locator('[data-slot="aui_user-message-root"]').filter({ hasText: text }).waitFor({ timeout: 5000 }).then(() => true, () => false)) return;
  }
  assert.fail("Conversation not found: " + text);
};
// Returns {url, guest} once the app finished its official handshake.
const nativeReady = async () => {
  await nativeFrame(page).waitFor({ timeout });
  const guest = await guestOf(nativeFrame(page));
  await guest.locator("#status").filter({ hasText: /^Ready$/ }).waitFor({ timeout });
  return { url: await nativeFrame(page).getAttribute("src"), guest };
};
const mcpReady = async () => {
  await mcpFrame(page).first().waitFor({ timeout });
  const guest = await guestOf(mcpFrame(page).first());
  await guest.locator("#structured").filter({ hasText: /^structured:APP_ONLY_SECRET_7f3a/ }).waitFor({ timeout });
  return { url: await mcpFrame(page).first().getAttribute("src"), guest };
};
// Both fixtures expose the same raw-wire `send`; call a tool by name from inside the sandboxed guest.
const guestCall = (guest, name) => guest.evaluate(tool => send("tools/call", { name: tool, arguments: tool === "refresh" ? { days: 7 } : {} })
  .then(result => "ok:" + (result.structuredContent?.count ?? result.content?.[0]?.text), error => String(error.message)), name);
const refresh = async guest => {
  await guest.locator("#refresh").click();
  await guest.locator("#status").filter({ hasText: /^Native handler executed$/ }).waitFor({ timeout });
  return Number(await guest.locator("#count").innerText());
};
const bump = async (guest, expected) => {
  await guest.locator("#bump").click();
  await guest.locator("#out").filter({ hasText: new RegExp("^mcp-app-bump-" + expected + "$") }).waitFor({ timeout });
};

try {
  await Promise.all([out, ...Object.values(dirs)].map(p => mkdir(p, { recursive: true })));
  const shipped = listPackage(resolve("release/linux-unpacked/resources/app.asar"));
  assert(!shipped.some(path => /native-app-fixture|mcp-apps-fixture|scripts[\\/]e2e/.test(path)), "Test fixtures must not be bundled");
  for (const name of ["native-app", "mcp-app-frame", "guest-frame"]) assert(shipped.some(path => path.includes(name + "-")), name + " must be a lazy chunk");
  // Build-output analysis: the entry chunk and document reference the lazy chunks only through dynamic import().
  const archive = resolve("release/linux-unpacked/resources/app.asar");
  const html = extractFile(archive, "dist-renderer/index.html").toString();
  const entryPath = shipped.find(path => /dist-renderer[\\/]assets[\\/]index-[^/\\]+\.js$/.test(path));
  assert(entryPath, "Entry chunk not found");
  const entry = extractFile(archive, entryPath.replace(/^[\\/]/, "")).toString();
  assert(!/(?:native-app|mcp-app-frame|guest-frame)-/.test(html), "index.html must not preload a lazy chunk");
  assert(!/\bfrom\s*["'`]\.\/(?:native-app|mcp-app-frame|guest-frame)-/.test(entry), "The entry chunk must not statically import a lazy chunk");
  assert.equal([...entry.matchAll(/import\(`\.\/(?:native-app|mcp-app-frame)-/g)].length, 2, "Both app views are dynamic imports");
  await writeFile(join(dirs["user-data"], "preferences.json"), JSON.stringify({ dismissSecurityNotice: true, theme: "dark" }));
  await mkdir(join(dirs.agent, "extensions"));
  await copyFile(fileURLToPath(new URL("./native-app-fixture.ts", import.meta.url)), join(dirs.agent, "extensions", "native-app-fixture.ts"));
  await writeFile(join(dirs.agent, "mcp.json"), JSON.stringify({ mcpServers: { appdemo: {
    command: process.execPath, args: [fileURLToPath(new URL("./mcp-apps-fixture.mjs", import.meta.url))],
    toolExposure: { show: "direct", broken: "direct" } } } }));
  fixture = await startFixture();
  await writeFile(join(dirs.agent, "models.json"), JSON.stringify({ providers: { fixture: {
    baseUrl: fixture.url, api: "openai-completions", apiKey: "$PI_E2E_GATEWAY_KEY", headers: { "x-fixture-key": "$PI_E2E_GATEWAY_KEY" },
    models: [{ id: "fixture-model", name: "Fixture E2E", reasoning: false, input: ["text"], contextWindow: 32768, maxTokens: 1024,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }] } } }));
  await writeFile(join(dirs.agent, "settings.json"), JSON.stringify({ defaultProvider: "fixture", defaultModel: "fixture-model",
    defaultThinkingLevel: "off", retry: { enabled: false } }));
  app = await electron.launch({ executablePath: resolve("release/linux-unpacked/pi-desktop"),
    args: [dirs.workspace, "--user-data-dir=" + dirs["user-data"], "--disable-gpu", ...(process.env.E2E_ELECTRON_ARGS?.split(" ").filter(Boolean) ?? [])],
    colorScheme: null, chromiumSandbox: false, env, timeout: 45000 });
  // Runtime request log (attached as early as Playwright allows); the build-output analysis above is the startup guarantee.
  const watch = win => {
    win.on("request", request => { if (lazyChunk.test(request.url())) requested.push(request.url()); });
    win.on("pageerror", error => errors.push(error.message));
  };
  app.on("window", watch);
  app.windows().forEach(watch);
  page = await app.firstWindow({ timeout: 45000 });
  if (process.env.E2E_ELECTRON_ARGS) await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1100, 760));
  await page.getByRole("textbox", { name: "Message input" }).waitFor({ timeout });

  // No graphical app yet: even with the experimental flag on, no renderer chunk may load.
  assert.equal(await page.evaluate(() => typeof window.pi.mcpApps), "object");
  assert.deepEqual(await loadedLazy(), [], "The AppBridge renderer must load only on demand");
  assert.deepEqual(await eagerChunks(), [], "No lazy chunk may be a script or preload of the clean desktop");
  await shot("01-clean");

  // One live session: inline MCP app in the conversation plus the native sidebar app.
  await prompt("E2E_MCP_APP", "MCP app yes verified.");
  await idle();
  const native = await nativeReady();
  const mcp = await mcpReady();
  assert.notEqual(native.url, mcp.url);
  const chunks = await loadedLazy();
  assert(chunks.length >= 3, "Lazy chunks load once apps exist: " + chunks);
  assert.equal(await lease(native.url), 200);
  assert.equal(await lease(mcp.url), 200);
  await shot("02-coexisting");

  // Both interact without revoking each other's lease; each reaches only its own handlers.
  const [thread] = await page.evaluate(() => window.pi.client.listThreads());
  assert.equal(await refresh(native.guest), 43);
  await bump(mcp.guest, 1);
  assert.equal(await lease(native.url), 200);
  assert.equal(await lease(mcp.url), 200);
  assert.match(await guestCall(native.guest, "bump"), /Tool not available/, "Native guest must not reach MCP tools");
  assert.match(await guestCall(native.guest, "show"), /Tool not available/);
  assert.match(await guestCall(mcp.guest, "refresh"), /Tool not available/, "MCP guest must not reach native handlers");
  assert.match(await guestCall(mcp.guest, "hold"), /Tool not available/);
  assert.equal(await guestCall(native.guest, "refresh"), "ok:44", "Native handler still works");
  assert.equal(await guestCall(mcp.guest, "bump"), "ok:2", "MCP tool still works");
  // The same boundary at the trusted IPC layer: a lease of one kind is meaningless to the other.
  const callId = await page.evaluate(async id => JSON.stringify(await window.pi.client.getThread(id)).match(/mcp-app-\d+/)[0], thread.id);
  const ipc = (name, ...args) => page.evaluate(([n, a]) => window.pi[n](...a).then(() => "resolved", e => String(e)), [name, args]);
  assert.match(await ipc("callNativeAppTool", thread.id, mcp.url, "refresh", '{"days":7}'), /Tool not available/);
  assert.match(await ipc("callNativeAppTool", thread.id, mcp.url, "bump", "{}"), /Tool not available/);
  assert.match(await page.evaluate(([id, call, url]) => window.pi.mcpApps.callTool(id, call, url, "refresh", { days: 7 }).then(() => "resolved", e => String(e)), [thread.id, callId, mcp.url]), /not available to apps/);
  assert.match(await page.evaluate(([id, call, url]) => window.pi.mcpApps.callTool(id, call, url, "bump", {}).then(() => "resolved", e => String(e)), [thread.id, callId, native.url]), /not available to apps/, "A native lease must not authorize MCP calls");
  await ipc("releaseNativeApp", thread.id, mcp.url);
  await page.evaluate(([id, url]) => window.pi.mcpApps.release(id, url), [thread.id, native.url]);
  assert.equal(await lease(native.url), 200, "An MCP release must not revoke a native lease");
  assert.equal(await lease(mcp.url), 200, "A native release must not revoke an MCP lease");
  await shot("03-interactions");

  // Conversation streaming continues, and neither frame remounts, while apps are mounted.
  await prompt("E2E_STREAM");
  await page.getByText("Streaming fixture", { exact: false }).first().waitFor({ timeout });
  await page.locator(".aui-composer-cancel").waitFor({ timeout });
  assert.equal(await nativeFrame(page).getAttribute("src"), native.url);
  assert.equal(await mcpFrame(page).first().getAttribute("src"), mcp.url);
  await shot("04-streaming");
  fixture.release();
  await page.locator('[data-slot="aui_assistant-message-root"]').filter({ hasText: "complete." }).last().waitFor({ timeout });
  await idle();
  assert.equal(await nativeFrame(page).getAttribute("src"), native.url, "Streaming must not remount the native app");
  assert.equal(await mcpFrame(page).first().getAttribute("src"), mcp.url, "Streaming must not remount the MCP app");
  assert.equal(await lease(native.url), 200);
  assert.equal(await lease(mcp.url), 200);
  await bump(mcp.guest, 3);
  assert.equal(await refresh(native.guest), 45);

  // A second thread has its own state and no app of the first.
  await page.getByRole("button", { name: "New Thread" }).click();
  await nativeFrame(page).waitFor({ state: "detached", timeout });
  await mcpFrame(page).first().waitFor({ state: "detached", timeout });
  await released(native.url);
  await released(mcp.url);
  await prompt("E2E_NATIVE_APP", "Native app verified.");
  await idle();
  const second = await nativeReady();
  assert.equal(await mcpFrame(page).count(), 0, "No MCP app may appear in the second thread");
  assert.equal(await refresh(second.guest), 43, "A fresh session must not inherit the first thread's native state");
  const threads = await page.evaluate(() => window.pi.client.listThreads());
  const other = threads.find(item => item.id !== thread.id);
  assert.match(await page.evaluate(([id, call, url]) => window.pi.mcpApps.callTool(id, call, url, "bump", {}).then(() => "resolved", e => String(e)), [other.id, callId, mcp.url]), /No MCP app for this thread/);
  assert.equal(await page.evaluate(([id, call]) => window.pi.mcpApps.describe(id, call), [other.id, callId]), undefined);
  await shot("05-second-thread");

  // A renderer reload drops every lease; both apps recover in the first thread.
  await open("E2E_MCP_APP");
  const before = { native: await nativeReady(), mcp: await mcpReady() };
  await page.reload();
  requested.length = 0;
  await page.getByRole("textbox", { name: "Message input" }).waitFor({ timeout });
  await released(before.native.url);
  await released(before.mcp.url);
  assert.deepEqual(await loadedLazy(), [], "A reloaded clean desktop must again not load the renderer");
  assert.deepEqual(await eagerChunks(), []);
  await open("E2E_MCP_APP");
  const after = { native: await nativeReady(), mcp: await mcpReady() };
  assert.notEqual(after.native.url, before.native.url);
  assert.notEqual(after.mcp.url, before.mcp.url);
  assert.equal(await refresh(after.native.guest), 46);
  await bump(after.mcp.guest, 4);
  assert.equal(await lease(after.native.url), 200);
  assert.equal(await lease(after.mcp.url), 200);
  await shot("06-after-reload");

  // Two MCP apps in one thread: exact leases, so releasing one affects neither the other's calls nor its own siblings.
  await prompt("E2E_MCP_APP second", "MCP app yes verified.");
  await idle();
  await page.waitForFunction(() => document.querySelectorAll('[data-slot="mcp-app-frame"]').length === 2, undefined, { timeout });
  const [urlOne, urlTwo] = await mcpFrame(page).evaluateAll(frames => frames.map(frame => frame.getAttribute("src")));
  const ids = await page.evaluate(async id => [...new Set(JSON.stringify(await window.pi.client.getThread(id)).match(/mcp-app-\d+/g))], thread.id);
  assert.equal(ids.length, 2);
  const call = (toolCallId, url) => page.evaluate(([id, tc, u]) => window.pi.mcpApps.callTool(id, tc, u, "bump", {}).then(() => "ok", e => String(e)), [thread.id, toolCallId, url]);
  assert.equal(await call(ids[0], urlOne), "ok");
  assert.equal(await call(ids[1], urlTwo), "ok");
  assert.match(await call(ids[1], urlOne), /not available to apps/, "A frame cannot act under the other app's tool call");
  await page.evaluate(([id, u]) => window.pi.mcpApps.release(id, u), [thread.id, urlTwo]);
  assert.match(await call(ids[1], urlTwo), /not available to apps/, "A released lease can no longer call");
  assert.equal(await call(ids[0], urlOne), "ok", "The sibling lease is unaffected");
  assert.equal(await lease(urlOne), 200);

  // Deleting the thread tears both down; the other thread is untouched.
  await page.evaluate(id => window.pi.client.deleteThread(id), thread.id);
  await released(after.native.url);
  await released(after.mcp.url);
  await shot("07-after-delete");
  assert.deepEqual(errors, []);
  assert.deepEqual(fixture.failures, []);
  console.log("COEXISTENCE_E2E_OK");
} catch (error) {
  if (page) await shot("failure").catch(() => {});
  console.error(error);
  console.error("Provider requests:", fixture?.requests.length ?? 0, "failures:", fixture?.failures ?? [], "renderer errors:", errors);
  if (page) console.error("UI:", await page.locator("body").innerText().catch(() => "unavailable"));
  process.exitCode = 1;
} finally {
  try { await app?.close(); } finally { await fixture?.close(); await rm(root, { recursive: true, force: true }); }
}
