// Real packaged custom distribution, separate from the default app's acceptance.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { _electron as electron } from "playwright";

const root = await mkdtemp(join(tmpdir(), "pi-branding-"));
const dirs = Object.fromEntries(["home", "config", "cache", "data", "agent", "workspace", "user-data"].map(n => [n, join(root, n)]));
const env = Object.fromEntries(["PATH", "DISPLAY", "XAUTHORITY", "LANG", "LC_ALL", "LD_LIBRARY_PATH"].filter(k => process.env[k]).map(k => [k, process.env[k]]));
Object.assign(env, { HOME: dirs.home, USERPROFILE: dirs.home, XDG_CONFIG_HOME: dirs.config,
  XDG_CACHE_HOME: dirs.cache, XDG_DATA_HOME: dirs.data, PI_CODING_AGENT_DIR: dirs.agent, PI_OFFLINE: "1" });
let app;
try {
  await Promise.all(Object.values(dirs).map(path => mkdir(path, { recursive: true })));
  await writeFile(join(dirs["user-data"], "preferences.json"), JSON.stringify({ dismissSecurityNotice: true }));
  app = await electron.launch({
    executablePath: resolve("release-branding/linux-unpacked/pi-desktop"),
    args: [dirs.workspace, "--user-data-dir=" + dirs["user-data"], "--disable-gpu"],
    chromiumSandbox: false, colorScheme: null, env, timeout: 45000,
  });
  const page = await app.firstWindow({ timeout: 45000 });
  await page.locator(".pi-desktop-title").filter({ hasText: /^Branding Proof$/ }).waitFor();
  assert.equal(await page.title(), "Branding Proof");
  assert.equal(await app.evaluate(({ app, BrowserWindow }) => app.getName() + ":" + BrowserWindow.getAllWindows()[0].getTitle()), "Branding Proof:Branding Proof");
  const logo = page.locator(".pi-desktop-logo");
  await logo.waitFor();
  await page.waitForFunction(() => document.querySelector(".pi-desktop-logo")?.naturalWidth > 0);
  assert.equal(await page.locator(".pi-desktop-sidebar").evaluate(el => getComputedStyle(el).width), "280px");
  for (const [label, expected, foreground] of [["Light", "rgb(0, 86, 145)", "rgb(255, 255, 255)"], ["Dark", "rgb(86, 181, 235)", "rgb(16, 16, 16)"]]) {
    await app.evaluate(({ Menu, BrowserWindow }, label) => {
      const view = Menu.getApplicationMenu().items.find(item => item.label === "View");
      const item = view.submenu.items.find(item => item.label === "Appearance").submenu.items.find(item => item.label === label);
      item.click(item, BrowserWindow.getFocusedWindow(), {});
    }, label);
    await page.waitForFunction(dark => document.documentElement.classList.contains("dark") === dark, label === "Dark");
    assert.equal(await page.locator(".pi-desktop-header").evaluate(el => getComputedStyle(el).backgroundColor), expected);
    assert.equal(await page.locator(".pi-desktop-title").evaluate(el => getComputedStyle(el).color), foreground);
    assert.equal(await page.locator(".pi-desktop-header > span").evaluate(el => getComputedStyle(el).color), foreground);
    await page.getByRole("textbox", { name: "Message input" }).waitFor();
    await page.screenshot({ path: "e2e-artifacts/branding-" + label.toLowerCase() + ".png", animations: "disabled" });
  }
  assert.equal(await page.evaluate(() => typeof window.require + ":" + typeof window.process), "undefined:undefined");
  console.log("BRANDING_OK packaged identity, local logo, CSS cascade, layout and both themes");
} finally {
  try { await app?.close(); } finally { await rm(root, { recursive: true, force: true }); }
}
