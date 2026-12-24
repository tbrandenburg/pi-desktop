// Electron is the OS boundary; the Pi adapter and workspace files remain real.
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const shell = vi.hoisted(() => {
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const frame = { url: "" };
  const contents = {
    mainFrame: frame, send: vi.fn(), isDestroyed: vi.fn(() => false), on: vi.fn(), setWindowOpenHandler: vi.fn(),
    session: { setPermissionRequestHandler: vi.fn(), setPermissionCheckHandler: vi.fn() },
  };
  const win = { webContents: contents, once: vi.fn(), show: vi.fn(), loadFile: vi.fn(async (_path: string) => {}), isDestroyed: () => false };
  return {
    handlers, frame, contents, win,
    protocol: { registerSchemesAsPrivileged: vi.fn(), handle: vi.fn() },
    notificationSupported: vi.fn(() => true), notificationShow: vi.fn(), notificationCreate: vi.fn(),
    nativeTheme: { themeSource: "system", get shouldUseDarkColors() { return this.themeSource === "dark"; } },
    BrowserWindow: vi.fn(function (_options: unknown) { return win; }),
    app: { isPackaged: true, getName: () => "pi-desktop", commandLine: { hasSwitch: () => false }, getPath: vi.fn(), setPath: vi.fn(), whenReady: async () => {}, on: vi.fn(), getVersion: () => "0.0.0-test", quit: vi.fn(), exit: vi.fn(), relaunch: vi.fn() },
    dialog: { showOpenDialog: vi.fn(), showMessageBox: vi.fn() },
    external: { openExternal: vi.fn(async (_url: string) => {}) },
    menu: { buildFromTemplate: vi.fn((template: unknown) => template), setApplicationMenu: vi.fn() },
  };
});
vi.mock("electron", () => ({
  app: shell.app, BrowserWindow: shell.BrowserWindow, dialog: shell.dialog,
  ipcMain: { handle: (name: string, handler: (...args: unknown[]) => unknown) => shell.handlers.set(name, handler) },
  Menu: shell.menu, nativeTheme: shell.nativeTheme, shell: shell.external, protocol: shell.protocol,
  Notification: Object.assign(function (options: unknown) { shell.notificationCreate(options); return { show: shell.notificationShow }; }, { isSupported: shell.notificationSupported }),
}));

let root: string;
let workspace: string;
let other: string;
let originalArgv: string[];
let windowOptions: unknown;
let denyWindow: () => unknown;
let navigate: (event: unknown) => void;
let startNavigation: (details: { isMainFrame: boolean; isSameDocument: boolean; frame?: { url: string } }) => void;
let frameNavigation: (details: { frame?: { url: string }; initiator?: { url: string }; preventDefault: () => void }) => void;
let permissionRequest: (...args: unknown[]) => void;
let permissionCheck: () => boolean;
let menuTemplate: unknown;
let serveApp: (request: { url: string }) => Response;
const entry = fileURLToPath(new URL("../../dist-renderer/index.html", import.meta.url));
const call = (name: string, ...args: unknown[]) => shell.handlers.get("pi:" + name)!({ sender: shell.contents, senderFrame: shell.frame }, ...args);
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "pi-electron-boundary-"));
  root = await realpath(root);
  workspace = join(root, "local");
  other = join(root, "other");
  const agentDir = join(root, "agent");
  await Promise.all([workspace, other, agentDir].map(p => mkdir(p, { recursive: true })));
  await mkdir(join(agentDir, "extensions"));
  await writeFile(join(agentDir, "extensions", "menu-fixture.ts"), `export default function(pi) {
    pi.registerCommand("theme-fixture", { handler: async () => pi.events.emit("pi-desktop:theme", { id: "theme", light: { "--color-background-primary": "#f0e0d0" }, dark: { "--color-background-primary": "#182132" } }) });
    pi.registerCommand("remove-theme-fixture", { handler: async () => pi.events.emit("pi-desktop:theme", { id: "theme", remove: true }) });
    pi.registerCommand("app-fixture", { handler: async () => pi.events.emit("pi-desktop:app", { id: "proof", location: "right-sidebar", html: "<h1>Proof</h1>", tools: { refresh: () => ({ content: [{ type: "text", text: "Ready" }] }) } }) });
    pi.registerCommand("menu-fixture", { handler: async () => pi.setSessionName("Menu fixture executed") });
    pi.registerCommand("shortcut-fixture", { handler: async () => pi.setSessionName("Shortcut fixture executed") });
    pi.registerCommand("second-shortcut", { handler: async () => pi.setSessionName("Second shortcut executed") });
    pi.registerCommand("invalid-shortcut", { handler: async () => pi.setSessionName("Invalid shortcut executed") });
    pi.registerCommand("setup-shortcuts", { handler: async () => {
      pi.events.emit("pi-desktop:menu", { command: "invalid-shortcut", label: "Reserved", accelerator: "CmdOrCtrl+Shift+Z" });
      pi.events.emit("pi-desktop:menu", { command: "invalid-shortcut", label: "Unmodified", accelerator: "T" });
      pi.events.emit("pi-desktop:menu", { command: "invalid-shortcut", label: "Wrong location", location: "sidebar", accelerator: "CmdOrCtrl+Shift+T" });
      pi.events.emit("pi-desktop:menu", { command: "missing", label: "Missing", accelerator: "CmdOrCtrl+Shift+T", replace: true });
      pi.events.emit("pi-desktop:menu", { command: "shortcut-fixture", label: "Shortcut", locations: ["menu", "sidebar"], accelerator: "CmdOrCtrl+Shift+T" });
      pi.events.emit("pi-desktop:menu", { command: "second-shortcut", label: "Second shortcut", accelerator: "CmdOrCtrl+Shift+T" });
    } });
    pi.registerCommand("update-shortcuts", { handler: async () => {
      pi.events.emit("pi-desktop:menu", { command: "shortcut-fixture", label: "Shortcut moved", accelerator: "CmdOrCtrl+Shift+K", replace: true });
    } });
    pi.registerCommand("remove-shortcuts", { handler: async () => {
      pi.events.emit("pi-desktop:menu", { command: "shortcut-fixture", label: null });
      pi.events.emit("pi-desktop:menu", { command: "second-shortcut", label: "Second without shortcut", replace: true });
    } });
    pi.registerCommand("widget-fixture", { handler: async () => pi.setSessionName("Widget fixture executed") });
    pi.registerCommand("setup-dashboard", { handler: async () => {
      pi.events.emit("pi-desktop:prompt", { id: "review", label: "Review", text: "Review changes" });
      pi.events.emit("pi-desktop:prompt", { id: "bad", label: "Bad", text: " " });
      pi.events.emit("pi-desktop:prompt", { id: "review", label: "Invalid", text: "x".repeat(8001) });
      pi.events.emit("pi-desktop:widget", { id: "dashboard", lines: ["Ready"], collapsible: true, location: "composer", actions: [
        { label: "Run", command: "widget-fixture" }, { label: "Missing", command: "missing" },
      ] });
      pi.events.emit("pi-desktop:widget", { id: "dashboard", lines: ["Invalid"], actions: [
        { label: "Bad", command: "widget-fixture args" },
      ] });
    } });
    pi.registerCommand("update-dashboard", { handler: async () => {
      pi.events.emit("pi-desktop:prompt", { id: "review", label: "Retry", text: "Review again" });
      pi.events.emit("pi-desktop:widget", { id: "dashboard", lines: ["Updated"], location: "sidebar", actions: [{ label: "Run", command: "widget-fixture" }] });
    } });
    pi.registerCommand("move-dashboard-header", { handler: async () => pi.events.emit("pi-desktop:widget", { id: "dashboard", lines: ["Header"], location: "header", actions: [{ label: "Run", command: "widget-fixture" }] }) });
    pi.registerCommand("move-dashboard-footer", { handler: async () => pi.events.emit("pi-desktop:widget", { id: "dashboard", lines: ["Footer"], location: "footer", actions: [{ label: "Run", command: "widget-fixture" }] }) });
    pi.registerCommand("move-dashboard-right-sidebar", { handler: async () => pi.events.emit("pi-desktop:widget", { id: "dashboard", lines: ["Right"], location: "right-sidebar", actions: [{ label: "Run", command: "widget-fixture" }] }) });
    pi.registerCommand("remove-dashboard", { handler: async () => {
      pi.events.emit("pi-desktop:prompt", { id: "review", text: null });
      pi.events.emit("pi-desktop:widget", { id: "dashboard", lines: null });
    } });
    pi.registerCommand("multi-fixture", { handler: async () => pi.setSessionName("Multi fixture executed") });
    pi.registerCommand("setup-multi", { handler: async () => {
      pi.events.emit("pi-desktop:menu", { command: "multi-fixture", label: "Multi", locations: ["menu", "sidebar", "composer", "header", "footer", "right-sidebar"] });
      pi.events.emit("pi-desktop:menu", { command: "multi-fixture", label: "Invalid", location: "header", locations: ["footer"], replace: true });
      pi.events.emit("pi-desktop:widget", { id: "context", lines: ["Context"], location: "composer" });
    } });
    pi.registerCommand("update-multi", { handler: async () => {
      pi.events.emit("pi-desktop:menu", { command: "multi-fixture", label: "Retry", locations: ["sidebar", "footer", "right-sidebar", "sidebar"], replace: true });
      pi.events.emit("pi-desktop:widget", { id: "context", lines: ["Moved"], location: "sidebar" });
    } });
    pi.registerCommand("remove-multi", { handler: async () => {
      pi.events.emit("pi-desktop:menu", { command: "multi-fixture", label: null });
      pi.events.emit("pi-desktop:widget", { id: "context", lines: null });
    } });
    pi.registerCommand("sidebar-fixture", { handler: async () => pi.setSessionName("Sidebar fixture executed") });
    pi.registerCommand("composer-fixture", { handler: async () => pi.setSessionName("Composer fixture executed") });
    pi.registerCommand("header-fixture", { handler: async () => {
      pi.events.emit("pi-desktop:status", { id: "git", text: "Updated" });
      pi.events.emit("pi-desktop:widget", { id: "project", lines: ["Updated line"] });
      pi.events.emit("pi-desktop:notify", { message: "Build complete", type: "warning" });
      pi.events.emit("pi-desktop:notify", { message: "Default notice" });
      pi.events.emit("pi-desktop:notify", { message: "Invalid", type: "bad" });
      pi.setSessionName("Header fixture executed");
    } });
    pi.registerCommand("footer-fixture", { handler: async () => {
      pi.events.emit("pi-desktop:status", { id: "git", text: null });
      pi.events.emit("pi-desktop:widget", { id: "project", lines: null });
      pi.setSessionName("Footer fixture executed");
    } });
    pi.on("session_start", (_event, ctx) => {
      pi.events.emit("pi-desktop:menu", { label: ctx.sessionManager.getSessionId(), command: "menu-fixture" });
      pi.events.emit("pi-desktop:menu", { label: "Duplicate", command: "menu-fixture" });
      pi.events.emit("pi-desktop:menu", { label: "Missing", command: "missing" });
      pi.events.emit("pi-desktop:menu", { label: "", command: "menu-fixture" });
      pi.events.emit("pi-desktop:menu", { label: "Sidebar " + ctx.sessionManager.getSessionId(), command: "sidebar-fixture", location: "sidebar" });
      pi.events.emit("pi-desktop:menu", { label: "Composer", command: "composer-fixture", location: "composer" });
      pi.events.emit("pi-desktop:menu", { label: "Header", command: "header-fixture", location: "header" });
      pi.events.emit("pi-desktop:menu", { label: "Footer", command: "footer-fixture", location: "footer" });
      pi.events.emit("pi-desktop:menu", { label: "Invalid location", command: "missing", location: "welcome" });
      pi.events.emit("pi-desktop:status", { id: "git", text: "  " + ctx.sessionManager.getSessionId() + "  " });
      pi.events.emit("pi-desktop:status", { id: "bad id", text: "Invalid" });
      pi.events.emit("pi-desktop:status", { id: "git", text: "x".repeat(161) });
      pi.events.emit("pi-desktop:status", { id: "missing", text: null });
      pi.events.emit("pi-desktop:widget", { id: "project", title: "Project", lines: ["Initial line"] });
      pi.events.emit("pi-desktop:widget", { id: "project", lines: [] });
      pi.events.emit("pi-desktop:widget", { id: "project", lines: ["x".repeat(241)] });
      pi.events.emit("pi-desktop:widget", { id: "missing", lines: null });
      pi.events.emit("pi-desktop:notify", { message: "Do not replay" });
      pi.events.emit("pi-desktop:menu", { label: "Missing sidebar", command: "missing", location: "sidebar" });
    });
  }`);
  originalArgv = process.argv;
  process.argv = ["pi-desktop", "--inspect=0", workspace];
  vi.stubEnv("PI_CODING_AGENT_DIR", agentDir);
  vi.stubEnv("PI_OFFLINE", "1");
  // Seed a different remembered workspace; the explicit CLI selection wins.
  const userData = join(root, ".pi-desktop");
  await mkdir(userData);
  await writeFile(join(userData, "preferences.json"), JSON.stringify({ lastWorkspace: other, theme: "dark" }));
  shell.app.getPath.mockImplementation((name: string) => name === "userData" ? userData : root);
  shell.dialog.showMessageBox.mockResolvedValueOnce({ response: 0 });
  const { startup } = await import("./index.mjs");
  await startup;
  expect(shell.app.exit).not.toHaveBeenCalled();
  expect(shell.protocol.registerSchemesAsPrivileged).toHaveBeenCalledExactlyOnceWith([{ scheme: "pi-desktop-app", privileges: { standard: true, secure: true } }]);
  expect(shell.protocol.handle).toHaveBeenCalledExactlyOnceWith("pi-desktop-app", expect.any(Function));
  expect(shell.dialog.showMessageBox).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: "pi-desktop — Agent security" }));
  expect(shell.app.setPath).toHaveBeenCalledWith("userData", join(root, ".pi-desktop"));
  expect(shell.win.loadFile).toHaveBeenCalledWith(entry);
  expect(JSON.parse(await readFile(join(userData, "preferences.json"), "utf8"))).toEqual({ lastWorkspace: workspace, theme: "dark" });
  expect(shell.nativeTheme.themeSource).toBe("dark");
  const show = shell.win.once.mock.calls.find(([name]) => name === "ready-to-show")![1];
  show();
  expect(shell.win.show).toHaveBeenCalledOnce();
  shell.frame.url = pathToFileURL(entry).href;
  // Vitest clears spies between tests; capture the actual startup registrations.
  expect(shell.dialog.showOpenDialog).not.toHaveBeenCalled();
  windowOptions = shell.BrowserWindow.mock.calls[0]![0];
  denyWindow = shell.contents.setWindowOpenHandler.mock.calls[0]![0];
  navigate = shell.contents.on.mock.calls.find(([name]) => name === "will-navigate")![1];
  startNavigation = shell.contents.on.mock.calls.find(([name]) => name === "did-start-navigation")![1];
  frameNavigation = shell.contents.on.mock.calls.find(([name]) => name === "will-frame-navigate")![1];
  permissionRequest = shell.contents.session.setPermissionRequestHandler.mock.calls[0]![0];
  permissionCheck = shell.contents.session.setPermissionCheckHandler.mock.calls[0]![0];
  menuTemplate = shell.menu.buildFromTemplate.mock.calls[0]![0];
  serveApp = shell.protocol.handle.mock.calls[0]![1];
});
afterAll(async () => {
  process.argv = originalArgv;
  const { getPiThreadSupervisor } = await import("@assistant-ui/react-pi/node");
  await getPiThreadSupervisor().dispose();
  vi.unstubAllEnvs();
  if (root) await rm(root, { recursive: true, force: true });
});

it("opens only the selected directory with sandboxed web preferences and denies navigation/permissions", () => {
  expect(windowOptions).toEqual(expect.objectContaining({
    title: "pi-desktop", show: false, backgroundColor: "#09090b",
    webPreferences: expect.objectContaining({ sandbox: true, nodeIntegration: false, contextIsolation: true }),
  }));
  expect(call("workspace")).toBe(workspace);
  expect(call("version")).toBe("0.0.0-test");
  expect(call("appName")).toBe("pi-desktop");
  expect(() => shell.handlers.get("pi:appName")!({ sender: {}, senderFrame: shell.frame })).toThrow("Untrusted IPC sender");
  expect(denyWindow()).toEqual({ action: "deny" });
  const preventDefault = vi.fn();
  navigate({ preventDefault });
  expect(preventDefault).toHaveBeenCalledOnce();
  const callback = vi.fn();
  permissionRequest(null, "camera", callback);
  expect(callback).toHaveBeenCalledWith(false);
  expect(permissionCheck()).toBe(false);
});

it("authorizes sender, main frame and exact local page before dispatching real Pi methods", async () => {
  const handler = shell.handlers.get("pi:listThreads")!;
  expect(() => handler({ sender: {}, senderFrame: shell.frame })).toThrow("Untrusted IPC sender");
  expect(() => handler({ sender: shell.contents, senderFrame: { url: shell.frame.url } })).toThrow("Untrusted IPC sender");
  const url = shell.frame.url;
  shell.frame.url = "https://example.invalid/";
  try { expect(() => call("listThreads")).toThrow("Untrusted IPC sender"); }
  finally { shell.frame.url = url; }
  expect(await call("listThreads")).toEqual([]);
  await expect(call("listThreads", { workspacePath: other })).rejects.toThrow("Workspace not selected");
  await expect(call("subscribe", "", "missing")).rejects.toThrow();
  await expect(call("subscribe", "key", "missing", { includeSnapshot: true })).rejects.toThrow("Thread not in selected workspace");
  await expect(call("subscribe", "key", "missing")).rejects.toThrow("Thread not in selected workspace");
  expect(call("unsubscribe", "key")).toBeUndefined();
  expect(shell.handlers.has("pi:eval")).toBe(false);
  for (const name of ["openNativeApp", "callNativeAppTool", "releaseNativeApp"]) {
    const handler = shell.handlers.get("pi:" + name)!;
    await expect(async () => handler({ sender: shell.contents, senderFrame: {} }, {})).rejects.toThrow("Untrusted IPC sender");
  }
  await expect(call("openNativeApp", { threadId: "missing", version: 1 })).rejects.toThrow("Thread not in selected workspace");
  await expect(call("callNativeAppTool", { threadId: "missing", url: "pi-desktop-app://missing/", name: "refresh", args: "{}" })).rejects.toThrow("Thread not in selected workspace");
});

it("relaunches only after native workspace selection and explicit confirmation", async () => {
  const template = menuTemplate as Array<{ label?: string; submenu?: Array<{ label?: string; click?: () => Promise<void> }> }>;
  const file = template.find(item => item.label === "File")!.submenu!;
  expect(file.some(item => item.label === "Reload Thread Resources")).toBe(false);
  const open = file.find(item => item.label === "Open Workspace…")!.click!;
  shell.dialog.showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] });
  await open();
  expect(shell.dialog.showOpenDialog).toHaveBeenLastCalledWith(shell.win, {
    title: "Select Workspace",
    buttonLabel: "Select Workspace",
    message: "Select a folder to use as your workspace.",
    properties: ["openDirectory"],
  });
  expect(shell.app.relaunch).not.toHaveBeenCalled();
  shell.dialog.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [other] });
  shell.dialog.showMessageBox.mockResolvedValueOnce({ response: 1 });
  await open();
  expect(shell.app.relaunch).not.toHaveBeenCalled();
  shell.dialog.showMessageBox.mockResolvedValueOnce({ response: 0 });
  await open();
  expect(shell.app.relaunch).toHaveBeenCalledWith({ args: [other] });
  expect(shell.app.quit).toHaveBeenCalledOnce();
});

it("initializes the appearance menu from preferences and persists each selection without losing the workspace", async () => {
  type Item = { label?: string; type?: string; checked?: boolean; click?: () => void; submenu?: Item[] };
  const view = (menuTemplate as Item[]).find(item => item.label === "View")!;
  const items = view.submenu!.find(item => item.label === "Appearance")!.submenu!;
  expect(items.map(({ label, type, checked }) => ({ label, type, checked }))).toEqual([
    { label: "System", type: "radio", checked: false },
    { label: "Light", type: "radio", checked: false },
    { label: "Dark", type: "radio", checked: true },
  ]);
  for (const [label, mode] of [["Light", "light"], ["Dark", "dark"], ["System", "system"]]) {
    items.find(item => item.label === label)!.click!();
    expect(shell.nativeTheme.themeSource).toBe(mode);
    expect(JSON.parse(await readFile(join(root, ".pi-desktop", "preferences.json"), "utf8"))).toEqual({ lastWorkspace: workspace, theme: mode });
  }
});

it("rejects unsupported TUI commands locally through the real SDK, even without a model", async () => {
  const thread = await call("createThread") as { metadata: { id: string } };
  const id = thread.metadata.id;
  const before = await call("getThread", id);
  for (const [command, notice] of [
    ["/quit", "Close pi-desktop to exit."],
    ["/exit", "Close pi-desktop to exit."],
    ["/model provider/model", "/model is not supported in pi-desktop."],
    ["/share", "/share is not supported in pi-desktop."],
  ]) {
    await expect(call("sendMessage", id, { content: command })).rejects.toThrow(notice);
  }
  expect(await call("getThread", id)).toEqual(before);
  await expect(call("createThread", { initialMessage: { content: "/settings" } }))
    .rejects.toThrow("/settings is not supported in pi-desktop.");
  await call("deleteThread", id);
});

it("checks sender and sanitizes invalid credential requests", async () => {
  for (const name of ["listProviderAuth", "saveApiKey", "removeApiKey"]) {
    expect(() => shell.handlers.get("pi:" + name)!({ sender: {}, senderFrame: shell.frame })).toThrow("Untrusted IPC sender");
  }
  await expect(call("saveApiKey", "", "synthetic-secret")).rejects.toThrow("Could not manage API key");
  await expect(call("removeApiKey", "")).rejects.toThrow("Could not manage API key");
});

it("opens credential settings only through the named native menu event", () => {
  const menu = menuTemplate as Array<{ label?: string; submenu?: Array<{ label?: string; click?: () => void }> }>;
  const action = menu.find(item => item.label === "File")!.submenu!.find(item => item.label === "Manage API keys…")!;
  action.click!();
  expect(shell.contents.send).toHaveBeenCalledWith("pi:manageApiKeys");
});

it("opens native Pi documentation and resets the warning without changing other preferences", async () => {
  type Item = { role?: string; label?: string; click?: () => void; submenu?: Item[] };
  const help = (menuTemplate as Item[]).find(item => item.role === "help")!.submenu!;
  for (const [label, file] of [["Pi security guide", "security.md"], ["Pi settings", "settings.md"], ["Pi sandboxing and isolation", "containerization.md"]]) {
    help.find(item => item.label === label)!.click!();
    expect(shell.external.openExternal).toHaveBeenLastCalledWith("https://github.com/earendil-works/pi/blob/v1.10.0/packages/coding-agent/docs/" + file);
  }
  const prefs = join(root, ".pi-desktop", "preferences.json");
  const previous = JSON.parse(await readFile(prefs, "utf8"));
  help.find(item => item.label === "Reset security warning")!.click!();
  expect(JSON.parse(await readFile(prefs, "utf8"))).toEqual({ ...previous, dismissSecurityNotice: false });
});

it("contributes only registered commands to the selected real session", async () => {
  type Item = { label?: string; enabled?: boolean; click?: () => void; submenu?: Item[] };
  const menu = () => (shell.menu.buildFromTemplate.mock.calls.at(-1)?.[0] as Item[] | undefined)?.find(i => i.label === "Extensions");
  const a = (await call("createThread") as { metadata: { id: string } }).metadata.id;
  const b = (await call("createThread") as { metadata: { id: string } }).metadata.id;
  expect(() => shell.handlers.get("pi:setMenuThread")!({ sender: {}, senderFrame: shell.frame }, a)).toThrow("Untrusted IPC sender");
  expect(() => call("setMenuThread", { id: a })).toThrow();
  call("setMenuThread", a);
  expect(menu()?.submenu?.map(i => i.label)).toEqual([a]);
  const stale = menu()!.submenu![0]!.click!;
  call("setMenuThread", b);
  expect(menu()?.submenu?.map(i => i.label)).toEqual([b]);
  stale();
  expect((await call("getThread", a) as { metadata: { title?: string } }).metadata.title).not.toBe("Menu fixture executed");
  expect(menu()?.submenu?.[0]?.enabled).toBe(true);
  await call("deleteThread", b);
  expect(menu()).toBeUndefined();
  call("setMenuThread", a);
  expect(menu()?.submenu?.[0]?.label).toBe(a);
  call("setMenuThread", null);
  expect(menu()).toBeUndefined();
  await call("deleteThread", a);
});

it("does not send actions to destroyed webContents during subscription teardown", () => {
  const thread = "shutdown-regression";
  shell.contents.isDestroyed.mockReturnValue(false);
  call("setMenuThread", thread);
  expect(shell.contents.send).toHaveBeenLastCalledWith("pi:desktopActions", expect.objectContaining({}));
  shell.contents.send.mockClear();
  shell.contents.isDestroyed.mockReturnValue(true);
  expect(() => call("setMenuThread", null)).not.toThrow();
  expect(shell.contents.send).not.toHaveBeenCalled();
  shell.contents.isDestroyed.mockReturnValue(false);
  call("setMenuThread", thread);
  expect(shell.contents.send).toHaveBeenLastCalledWith("pi:desktopActions", expect.objectContaining({}));
  call("setMenuThread", null);
});

it("publishes only selected session actions and guards renderer invocations", async () => {
  type Snapshot = import("../shared/desktop-actions.js").DesktopActions;
  const a = (await call("createThread") as { metadata: { id: string } }).metadata.id;
  const b = (await call("createThread") as { metadata: { id: string } }).metadata.id;
  const first = call("setMenuThread", a) as Snapshot;
  expect(first).toMatchObject({ threadId: a, items: [
    { label: "Sidebar " + a, command: "sidebar-fixture", location: "sidebar", enabled: true },
    { label: "Composer", command: "composer-fixture", location: "composer", enabled: true },
    { label: "Header", command: "header-fixture", location: "header", enabled: true },
    { label: "Footer", command: "footer-fixture", location: "footer", enabled: true },
  ], statuses: [{ id: "git", text: a }], widgets: [{ id: "project", title: "Project", lines: ["Initial line"], location: "sidebar" }] });
  expect(first.items).toHaveLength(4);
  expect(shell.contents.send).toHaveBeenLastCalledWith("pi:desktopActions", first);
  const request = { threadId: a, revision: first.revision, command: "sidebar-fixture", location: "sidebar" };
  const handler = shell.handlers.get("pi:runExtensionAction")!;
  expect(() => handler({ sender: {}, senderFrame: shell.frame }, request)).toThrow("Untrusted IPC sender");
  expect(() => call("runExtensionAction", { ...request, command: "sidebar-fixture args" })).toThrow();
  expect(() => call("runExtensionAction", { ...request, location: "menu" })).toThrow();
  const second = call("setMenuThread", b) as Snapshot;
  expect(second.items[0]?.label).toBe("Sidebar " + b);
  await call("runExtensionAction", request);
  const again = call("setMenuThread", a) as Snapshot;
  await call("runExtensionAction", request);
  await call("runExtensionAction", { ...request, revision: again.revision, command: "menu-fixture" });
  await call("runExtensionAction", { ...request, revision: again.revision, location: "composer" });
  expect((await call("getThread", a) as { metadata: { title?: string } }).metadata.title).not.toBe("Sidebar fixture executed");
  expect((await call("getThread", a) as { metadata: { title?: string } }).metadata.title).not.toBe("Menu fixture executed");
  await call("deleteThread", a);
  expect((call("setMenuThread", a) as Snapshot).items).toEqual([]);
  await call("runExtensionAction", { ...request, revision: again.revision });
  expect(call("setMenuThread", null)).toMatchObject({ items: [], statuses: [], widgets: [] });
  await call("deleteThread", b);
});

it("updates and clears selected session text and delivers only live selected notifications", async () => {
  type Snapshot = import("../shared/desktop-actions.js").DesktopActions;
  const a = (await call("createThread") as { metadata: { id: string } }).metadata.id;
  const b = (await call("createThread") as { metadata: { id: string } }).metadata.id;
  const select = (id: string | null) => call("setMenuThread", id) as Snapshot;
  const initial = select(a);
  expect(initial.statuses).toEqual([{ id: "git", text: a }]);
  expect(initial.widgets).toEqual([{ id: "project", title: "Project", lines: ["Initial line"], location: "sidebar" }]);
  expect(shell.notificationShow).not.toHaveBeenCalled();
  await call("sendMessage", b, { content: "/header-fixture" });
  expect(shell.notificationShow).not.toHaveBeenCalled();
  expect(select(a)).toEqual(initial);
  const updatedB = select(b);
  expect(updatedB.statuses).toEqual([{ id: "git", text: "Updated" }]);
  expect(updatedB.widgets).toEqual([{ id: "project", title: "project", lines: ["Updated line"], location: "sidebar" }]);
  expect(shell.notificationShow).not.toHaveBeenCalled();
  const current = select(a);
  await call("runExtensionAction", { threadId: a, revision: current.revision, command: "header-fixture", location: "header" });
  expect(select(a)).toMatchObject({ statuses: updatedB.statuses, widgets: updatedB.widgets });
  expect(shell.notificationCreate.mock.calls).toEqual([[{ title: "pi-desktop — warning", body: "Build complete" }], [{ title: "pi-desktop", body: "Default notice" }]]);
  expect(shell.notificationShow).toHaveBeenCalledTimes(2);
  expect((await call("getThread", a) as { metadata: { title: string } }).metadata.title).toBe("Header fixture executed");
  shell.notificationSupported.mockReturnValueOnce(false).mockReturnValueOnce(false);
  await call("sendMessage", a, { content: "/header-fixture" });
  expect(shell.notificationShow).toHaveBeenCalledTimes(2);
  await call("runExtensionAction", { threadId: a, revision: select(a).revision, command: "footer-fixture", location: "footer" });
  expect(select(a)).toMatchObject({ statuses: [], widgets: [] });
  expect((await call("getThread", a) as { metadata: { title: string } }).metadata.title).toBe("Footer fixture executed");
  expect(select(b).statuses).toEqual(updatedB.statuses);
  await call("deleteThread", b);
  expect(select(b)).toMatchObject({ items: [], statuses: [], widgets: [] });
  select(null);
  await call("deleteThread", a);
});

it("supports multiple locations, explicit replacement, removal and widget moves without reviving stale actions", async () => {
  type Snapshot = import("../shared/desktop-actions.js").DesktopActions;
  type Item = { label?: string; enabled?: boolean; click?: () => void; submenu?: Item[] };
  const menu = () => (shell.menu.buildFromTemplate.mock.calls.at(-1)?.[0] as Item[] | undefined)?.find(i => i.label === "Extensions")?.submenu ?? [];
  const a = (await call("createThread") as { metadata: { id: string } }).metadata.id;
  const b = (await call("createThread") as { metadata: { id: string } }).metadata.id;
  const select = (id: string | null) => call("setMenuThread", id) as Snapshot;
  const multi = (snapshot: Snapshot) => snapshot.items.filter(item => item.command === "multi-fixture");
  const invoke = (command: string) => call("sendMessage", a, { content: "/" + command });
  select(a);
  await invoke("setup-multi");
  const first = select(a);
  expect(multi(first)).toEqual([
    { command: "multi-fixture", label: "Multi", location: "sidebar", enabled: true },
    { command: "multi-fixture", label: "Multi", location: "composer", enabled: true },
    { command: "multi-fixture", label: "Multi", location: "header", enabled: true },
    { command: "multi-fixture", label: "Multi", location: "footer", enabled: true },
    { command: "multi-fixture", label: "Multi", location: "right-sidebar", enabled: true },
  ]);
  expect(first.widgets).toContainEqual({ id: "context", title: "context", lines: ["Context"], location: "composer" });
  expect(menu().filter(item => item.label === "Multi")).toHaveLength(1);
  const staleMenu = menu().find(item => item.label === "Multi")!.click!;
  expect(multi(select(b))).toEqual([]);
  expect(select(b).widgets.some(widget => widget.id === "context")).toBe(false);
  select(a);
  await invoke("update-multi");
  const updated = select(a);
  expect(multi(updated)).toEqual([
    { command: "multi-fixture", label: "Retry", location: "sidebar", enabled: true },
    { command: "multi-fixture", label: "Retry", location: "footer", enabled: true },
    { command: "multi-fixture", label: "Retry", location: "right-sidebar", enabled: true },
  ]);
  expect(updated.widgets).toContainEqual({ id: "context", title: "context", lines: ["Moved"], location: "sidebar" });
  expect(menu().some(item => item.label === "Multi" || item.label === "Retry")).toBe(false);
  staleMenu();
  await call("runExtensionAction", { threadId: a, revision: first.revision, command: "multi-fixture", location: "sidebar" });
  await call("runExtensionAction", { threadId: a, revision: updated.revision, command: "multi-fixture", location: "composer" });
  expect((await call("getThread", a) as { metadata: { title: string } }).metadata.title).not.toBe("Multi fixture executed");
  await call("runExtensionAction", { threadId: a, revision: updated.revision, command: "multi-fixture", location: "right-sidebar" });
  expect((await call("getThread", a) as { metadata: { title: string } }).metadata.title).toBe("Multi fixture executed");
  await call("renameThread", a, "After execution");
  await invoke("remove-multi");
  const removed = select(a);
  expect(multi(removed)).toEqual([]);
  expect(removed.widgets.some(widget => widget.id === "context")).toBe(false);
  await call("runExtensionAction", { threadId: a, revision: removed.revision, command: "multi-fixture", location: "footer" });
  expect((await call("getThread", a) as { metadata: { title: string } }).metadata.title).toBe("After execution");
  await invoke("multi-fixture");
  expect((await call("getThread", a) as { metadata: { title: string } }).metadata.title).toBe("Multi fixture executed");
  select(null);
  await call("deleteThread", a);
  await call("deleteThread", b);
});

it("scopes prompt templates and widget command buttons to the selected live session", async () => {
  type Snapshot = import("../shared/desktop-actions.js").DesktopActions;
  const a = (await call("createThread") as { metadata: { id: string } }).metadata.id;
  const b = (await call("createThread") as { metadata: { id: string } }).metadata.id;
  const select = (id: string | null) => call("setMenuThread", id) as Snapshot;
  const invoke = (command: string) => call("sendMessage", a, { content: "/" + command });
  const title = async () => (await call("getThread", a) as { metadata: { title: string } }).metadata.title;
  select(a);
  await invoke("setup-dashboard");
  const first = select(a);
  expect(first.prompts).toEqual([{ id: "review", label: "Review", text: "Review changes" }]);
  expect(first.widgets).toContainEqual({ id: "dashboard", title: "dashboard", lines: ["Ready"], collapsible: true, location: "composer",
    actions: [{ label: "Run", command: "widget-fixture", enabled: true }] });
  expect(first.items.some(item => item.command === "widget-fixture")).toBe(false);
  const request = { threadId: a, revision: first.revision, command: "widget-fixture", location: "composer", widgetId: "dashboard" };
  expect(() => call("runExtensionAction", { ...request, widgetId: "bad id" })).toThrow();
  expect(() => call("runExtensionAction", { ...request, location: "menu" })).toThrow();
  await call("runExtensionAction", { ...request, location: "header" });
  await call("runExtensionAction", { ...request, widgetId: "unknown" });
  await call("runExtensionAction", { ...request, command: "menu-fixture" });
  await call("runExtensionAction", { threadId: a, revision: first.revision, command: request.command, location: "composer" });
  expect(await title()).not.toBe("Widget fixture executed");
  expect(await title()).not.toBe("Menu fixture executed");
  expect(select(b).prompts).toEqual([]);
  expect(select(b).widgets.some(widget => widget.id === "dashboard")).toBe(false);
  await call("runExtensionAction", request);
  expect(await title()).not.toBe("Widget fixture executed");
  const again = select(a);
  await call("runExtensionAction", { ...request, revision: again.revision });
  expect(await title()).toBe("Widget fixture executed");
  await call("renameThread", a, "After widget execution");
  await invoke("update-dashboard");
  const updated = select(a);
  expect(updated.prompts).toEqual([{ id: "review", label: "Retry", text: "Review again" }]);
  expect(updated.widgets).toContainEqual({ id: "dashboard", title: "dashboard", lines: ["Updated"], location: "sidebar",
    actions: [{ label: "Run", command: "widget-fixture", enabled: true }] });
  await call("runExtensionAction", { ...request, revision: updated.revision });
  await call("runExtensionAction", { ...request, location: "sidebar" });
  expect(await title()).toBe("After widget execution");
  for (const [location, line] of [["header", "Header"], ["footer", "Footer"], ["right-sidebar", "Right"]] as const) {
    await invoke("move-dashboard-" + location);
    const moved = select(a);
    expect(moved.widgets).toContainEqual({ id: "dashboard", title: "dashboard", lines: [line], location,
      actions: [{ label: "Run", command: "widget-fixture", enabled: true }] });
    await call("runExtensionAction", { ...request, revision: moved.revision, location: "sidebar" });
    expect(await title()).toBe("After widget execution");
    await call("runExtensionAction", { ...request, revision: moved.revision, location });
    expect(await title()).toBe("Widget fixture executed");
    await call("renameThread", a, "After widget execution");
  }
  await invoke("remove-dashboard");
  const removed = select(a);
  expect(removed.prompts).toEqual([]);
  expect(removed.widgets.some(widget => widget.id === "dashboard")).toBe(false);
  await call("runExtensionAction", { ...request, revision: removed.revision, location: "sidebar" });
  expect(await title()).toBe("After widget execution");
  await invoke("setup-dashboard");
  await call("deleteThread", a);
  expect(select(a)).toMatchObject({ prompts: [], widgets: [] });
  select(null);
  await call("deleteThread", b);
});

it("allocates local native shortcuts to selected registered commands without overriding reserved keys", async () => {
  type Item = { label?: string; enabled?: boolean; accelerator?: string; click?: () => void; submenu?: Item[] };
  const menu = () => (shell.menu.buildFromTemplate.mock.calls.at(-1)?.[0] as Item[] | undefined)?.find(i => i.label === "Extensions")?.submenu ?? [];
  const find = (label: string) => menu().find(item => item.label === label);
  const a = (await call("createThread") as { metadata: { id: string } }).metadata.id;
  const b = (await call("createThread") as { metadata: { id: string } }).metadata.id;
  const invoke = (command: string) => call("sendMessage", a, { content: "/" + command });
  call("setMenuThread", a);
  await invoke("setup-shortcuts");
  expect(find("Shortcut")).toMatchObject({ enabled: true, accelerator: "CmdOrCtrl+Shift+T" });
  expect(find("Second shortcut")).toMatchObject({ enabled: true });
  expect(find("Second shortcut")?.accelerator).toBeUndefined();
  expect(menu().map(item => item.label)).toEqual([a, "Shortcut", "Second shortcut"]);
  const stale = find("Shortcut")!.click!;
  call("setMenuThread", b);
  expect(menu().map(item => item.label)).toEqual([b]);
  stale();
  expect((await call("getThread", a) as { metadata: { title: string } }).metadata.title).not.toBe("Shortcut fixture executed");
  call("setMenuThread", a);
  await invoke("update-shortcuts");
  expect(find("Shortcut")).toBeUndefined();
  expect(find("Shortcut moved")?.accelerator).toBe("CmdOrCtrl+Shift+K");
  expect(find("Second shortcut")?.accelerator).toBe("CmdOrCtrl+Shift+T");
  stale();
  expect((await call("getThread", a) as { metadata: { title: string } }).metadata.title).not.toBe("Shortcut fixture executed");
  const removed = find("Shortcut moved")!.click!;
  await invoke("remove-shortcuts");
  expect(find("Shortcut moved")).toBeUndefined();
  expect(find("Second without shortcut")?.accelerator).toBeUndefined();
  expect(find("Second without shortcut")?.enabled).toBe(true);
  removed();
  expect((await call("getThread", a) as { metadata: { title: string } }).metadata.title).not.toBe("Shortcut fixture executed");
  await call("deleteThread", a);
  expect(menu()).toEqual([]);
  call("setMenuThread", null);
  await call("deleteThread", b);
});

it("preserves app leases on subframe and same-document navigation; revokes them on renderer reload", async () => {
  const threadId = (await call("createThread") as { metadata: { id: string } }).metadata.id;
  call("setMenuThread", threadId);
  await call("sendMessage", threadId, { content: "/app-fixture" });
  const snapshot = call("setMenuThread", threadId) as import("../shared/desktop-actions.js").DesktopActions;
  expect(snapshot.apps[0]).toMatchObject({ id: "proof", title: "proof" });
  const { url } = await call("openNativeApp", { threadId, version: snapshot.apps[0]!.version }) as { url: string };
  const request = { threadId, url, name: "refresh", args: "{}" };
  for (const details of [{ isMainFrame: false, isSameDocument: false }, { isMainFrame: true, isSameDocument: true }]) {
    startNavigation(details);
    await expect(call("callNativeAppTool", request)).resolves.toEqual({ content: [{ type: "text", text: "Ready" }] });
    expect(call("setMenuThread", threadId)).toEqual(snapshot);
  }
  const preventDefault = vi.fn();
  frameNavigation({ frame: { url: "about:blank" }, preventDefault });
  expect(preventDefault).not.toHaveBeenCalled();
  startNavigation({ isMainFrame: false, isSameDocument: true, frame: { url } });
  await expect(call("callNativeAppTool", request)).resolves.toEqual({ content: [{ type: "text", text: "Ready" }] });
  frameNavigation({ frame: { url: url + "#fragment" }, preventDefault });
  expect(preventDefault).toHaveBeenCalledOnce();
  await expect(call("callNativeAppTool", request)).rejects.toThrow("Tool not available");
  const reopened = await call("openNativeApp", { threadId, version: snapshot.apps[0]!.version }) as { url: string };
  startNavigation({ isMainFrame: false, isSameDocument: false, frame: { url: reopened.url } });
  await expect(call("callNativeAppTool", { ...request, url: reopened.url })).rejects.toThrow("Tool not available");
  expect(call("setMenuThread", threadId)).toEqual(snapshot);
  const finalFrame = await call("openNativeApp", { threadId, version: snapshot.apps[0]!.version }) as { url: string };
  startNavigation({ isMainFrame: true, isSameDocument: false });
  await expect(call("callNativeAppTool", { ...request, url: finalFrame.url })).rejects.toThrow("Tool not available");
  expect((call("setMenuThread", threadId) as import("../shared/desktop-actions.js").DesktopActions).apps).toEqual(snapshot.apps);
  // Deleting the selected session must revoke its frame as well as its contributions.
  const deletedFrame = await call("openNativeApp", { threadId, version: snapshot.apps[0]!.version }) as { url: string };
  expect(serveApp(deletedFrame).status).toBe(200);
  await call("deleteThread", threadId);
  expect(serveApp(deletedFrame).status).toBe(404);
  expect((call("setMenuThread", threadId) as import("../shared/desktop-actions.js").DesktopActions).apps).toEqual([]);
  call("setMenuThread", null);
});

it("isolates contributed themes to the selected live Pi session and clears them on removal", async () => {
  type Snapshot = import("../shared/desktop-actions.js").DesktopActions;
  const a = (await call("createThread") as { metadata: { id: string } }).metadata.id;
  const b = (await call("createThread") as { metadata: { id: string } }).metadata.id;
  const select = (id: string | null) => call("setMenuThread", id) as Snapshot;
  select(a);
  await call("sendMessage", a, { content: "/theme-fixture" });
  expect(select(a).theme).toEqual({ id: "theme", light: { "--color-background-primary": "#f0e0d0" }, dark: { "--color-background-primary": "#182132" } });
  expect(select(b).theme).toBeUndefined();
  expect(select(null).theme).toBeUndefined();
  expect(select(a).theme?.id).toBe("theme");
  await call("sendMessage", a, { content: "/remove-theme-fixture" });
  expect(select(a).theme).toBeUndefined();
  await call("sendMessage", a, { content: "/theme-fixture" });
  await call("deleteThread", a);
  expect(select(a).theme).toBeUndefined();
  select(null);
  await call("deleteThread", b);
});


it("reloads a saved requesting thread without loading newly added untrusted project resources", async () => {
  const { SessionManager } = await import("@earendil-works/pi-coding-agent");
  const agentDir = join(root, "agent");
  const sessionDir = join(agentDir, "sessions", "--" + workspace.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-") + "--");
  const saved = SessionManager.create(workspace, sessionDir);
  saved.appendMessage({ role: "user", content: "Reload history", timestamp: Date.now() });
  saved.appendSessionInfo("Reload history");
  const threadId = saved.getSessionId();
  // Creating a normal thread invalidates the supervisor's saved-session catalog.
  const second = (await call("createThread") as { metadata: { id: string } }).metadata.id;
  const globalFile = join(agentDir, "extensions", "reload-test.ts");
  const providerFile = join(agentDir, "extensions", "reload-provider.ts");
  const projectDir = join(workspace, ".pi", "extensions");
  const projectFile = join(projectDir, "untrusted-reload.ts");
  const type = (id: string, label: string, nativeApp = false) => `export default function(pi) {
    pi.registerCommand("${id}", { handler: async () => pi.setSessionName("${label}") });
    pi.on("session_start", () => pi.events.emit("pi-desktop:menu", {
      command: "${id}", label: "${label}", location: "sidebar",
    }));
    ${nativeApp ? 'pi.on("session_start", () => pi.events.emit("pi-desktop:app", { id: "reload-app", html: "<h1>Reloaded app</h1>", location: "header", tools: { refresh: () => ({ content: [{ type: "text", text: "Reloaded" }] }) } }));' : ""}
  }`;
  type Actions = import("../shared/desktop-actions.js").DesktopActions;
  const actions = () => call("setMenuThread", threadId) as Actions;
  const requestReload = () => call("sendMessage", threadId, { content: "/reload" });
  const successes = () => shell.notificationCreate.mock.calls.filter(([options]) =>
    (options as { body?: string })?.body === "Thread resources reloaded.").length;
  const waitForReload = (before: number) => vi.waitFor(() => expect(successes()).toBe(before + 1));
  const reload = async () => {
    const before = successes();
    await requestReload();
    await waitForReload(before);
  };
  const waitForReloadError = async (before: number) => {
    await vi.waitFor(() => {
      expect(shell.dialog.showMessageBox).toHaveBeenCalledTimes(before + 1);
      expect(shell.dialog.showMessageBox.mock.calls.at(-1)?.[1]).toMatchObject({
        type: "error", message: "Could not reload thread resources.",
      });
    });
    // The error dialog runs before reload teardown; observe a real guarded operation.
    await vi.waitFor(async () => expect(await call("clearQueue", threadId)).toEqual({ steering: [], followUp: [] }));
  };
  try {
    await call("subscribe", "reload-test", threadId, { includeSnapshot: true });
    actions();
    await vi.waitFor(() => expect(actions().items.length).toBeGreaterThan(0));
    const prior = await call("getThread", threadId) as { messages: unknown[] };
    await call("sendMessage", threadId, { content: "/app-fixture" });
    const app = actions().apps[0]!;
    const lease = await call("openNativeApp", { threadId, version: app.version }) as { url: string };
    await mkdir(projectDir, { recursive: true });
    await writeFile(projectFile, type("untrusted-reload", "Untrusted reload resource"));
    await writeFile(globalFile, type("trusted-reload", "Trusted reload resource"));
    await writeFile(providerFile, `export default function(pi) {
      pi.registerProvider("reload-provider", { baseUrl: "http://127.0.0.1:1/v1", api: "openai-completions", apiKey: "fixture",
        models: [{ id: "reload-model", name: "Reload model", reasoning: true, input: ["text"], contextWindow: 8192, maxTokens: 1024,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }] });
    }`);
    expect(actions().items.some(i => i.command === "trusted-reload")).toBe(false);
    // A real upstream listener that is not owned by desktop IPC prevents eviction.
    // The existing contribution and lease must survive that refused operation.
    const { getPiThreadSupervisor } = await import("@assistant-ui/react-pi/node");
    let stop: (() => void) | undefined;
    try {
      await new Promise<void>(resolve => {
        stop = getPiThreadSupervisor().subscribe(threadId, event => {
          if (event.type === "snapshot") resolve();
        });
      });
      await requestReload();
      await waitForReloadError(0);
      expect(shell.dialog.showMessageBox).toHaveBeenCalledExactlyOnceWith(expect.anything(), expect.objectContaining({
        type: "error", message: "Could not reload thread resources.",
      }));
      expect(actions().apps).toEqual([app]);
      expect(actions().items.some(i => i.command === "trusted-reload")).toBe(false);
      expect(await call("callNativeAppTool", { threadId, url: lease.url, name: "refresh", args: "{}" }))
        .toEqual({ content: [{ type: "text", text: "Ready" }] });
    } finally { stop?.(); }
    shell.dialog.showMessageBox.mockClear();
    await reload();
    await vi.waitFor(() => expect(actions().items.some(i => i.command === "trusted-reload")).toBe(true));
    expect(actions().items.some(i => i.command === "untrusted-reload")).toBe(false);
    expect(actions().apps).toEqual([]);
    await expect(call("callNativeAppTool", { threadId, url: lease.url, name: "refresh", args: "{}" })).rejects.toThrow("Tool not available");
    expect((await call("getThread", threadId) as { messages: unknown[] }).messages).toEqual(prior.messages);
    expect(shell.dialog.showMessageBox).not.toHaveBeenCalled();
    await call("setModel", threadId, { provider: "reload-provider", modelId: "reload-model" });
    await call("setThinkingLevel", threadId, "low");
    const expectedConfig = { provider: "reload-provider", modelId: "reload-model", thinkingLevel: "low" };
    const config = async () => (await call("getThread", threadId) as import("@assistant-ui/react-pi").PiThreadSnapshot).metadata.config;
    const selectFixture = async () => {
      await call("setModel", threadId, { provider: "reload-provider", modelId: "reload-model" });
      await call("setThinkingLevel", threadId, "low");
      expect(await config()).toEqual(expectedConfig);
    };
    const expectSelectionResult = async (before: number) => {
      const current = await config();
      if (current?.provider === expectedConfig.provider && current.modelId === expectedConfig.modelId && current.thinkingLevel === expectedConfig.thinkingLevel) {
        expect(current).toEqual(expectedConfig);
        expect(shell.dialog.showMessageBox).toHaveBeenCalledTimes(before);
      } else {
        expect(shell.dialog.showMessageBox).toHaveBeenCalledTimes(before + 1);
        expect(shell.dialog.showMessageBox.mock.calls.at(-1)?.[1]).toMatchObject({
          type: "warning", message: "Thread resources reloaded, but the model selection changed.",
          detail: `Previous: reload-provider/reload-model (thinking: low)\nCurrent: ${current?.provider && current.modelId ? `${current.provider}/${current.modelId}` : "Unavailable"} (thinking: ${current?.thinkingLevel ?? "unknown"})\n\nCheck the model picker before continuing.`,
        });
      }
    };
    expect(await config()).toEqual(expectedConfig);
    await writeFile(globalFile, type("edited-reload", "Edited resource", true));
    // Start another cold open during the gap between menu cleanup and reopen.
    let begin!: () => void;
    const removed = new Promise<void>(resolve => { begin = resolve; });
    const concurrent = removed.then(() => call("createThread")) as Promise<{ metadata: { id: string } }>;
    let openApp: Promise<{ url: string }> | undefined;
    shell.contents.send.mockImplementation((channel, state) => {
      if (channel !== "pi:desktopActions" || state.threadId !== threadId) return;
      if (!state.items.length) begin();
      const app = state.apps.find((item: { id: string }) => item.id === "reload-app");
      if (app && !openApp) {
        // Renderer mounts fresh contributions immediately, before the reload resolves.
        openApp = call("openNativeApp", { threadId, version: app.version }) as Promise<{ url: string }>;
        void openApp.catch(() => {});
      }
    });
    try {
      await reload();
      expect(openApp).toBeDefined();
      const freshLease = await openApp!;
      expect(await call("callNativeAppTool", { threadId, url: freshLease.url, name: "refresh", args: "{}" }))
        .toEqual({ content: [{ type: "text", text: "Reloaded" }] });
      const otherId = (await concurrent).metadata.id;
      const otherActions = call("setMenuThread", otherId) as Actions;
      expect(otherActions.items.filter(i => i.command.endsWith("-reload")).map(i => i.command)).toEqual(["edited-reload"]);
      await call("deleteThread", otherId);
      await expectSelectionResult(0);
    } finally {
      shell.contents.send.mockReset();
    }
    expect(actions().items.filter(i => i.command.endsWith("-reload")).map(i => i.command)).toEqual(["edited-reload"]);
    await call("sendMessage", threadId, { content: "/edited-reload" });
    expect((await call("getThread", threadId) as { metadata: { title: string } }).metadata.title).toBe("Edited resource");
    await selectFixture();
    const beforeError = shell.dialog.showMessageBox.mock.calls.length;
    await writeFile(globalFile, "export default function broken(");
    await requestReload();
    await waitForReloadError(beforeError);
    expect(shell.dialog.showMessageBox).toHaveBeenCalledTimes(beforeError + 1);
    expect(shell.dialog.showMessageBox.mock.calls.at(-1)?.[1]).toMatchObject({ type: "error", message: "Could not reload thread resources." });
    expect(actions().items.some(i => i.command === "edited-reload")).toBe(false);
    await writeFile(globalFile, type("recovered-reload", "Recovered resource"));
    await selectFixture();
    const beforeRecovery = shell.dialog.showMessageBox.mock.calls.length;
    // The request is tied to its originating thread, not the current selection.
    call("setMenuThread", second);
    await reload();
    expect((call("setMenuThread", second) as Actions).items.some(i => i.command === "recovered-reload")).toBe(false);
    await expectSelectionResult(beforeRecovery);
    expect(actions().items.filter(i => i.command.endsWith("-reload")).map(i => i.command)).toEqual(["recovered-reload"]);
    await selectFixture();
    const beforeRemoval = shell.dialog.showMessageBox.mock.calls.length;
    await rm(globalFile);
    await reload();
    expect(actions().items.some(i => i.command.endsWith("-reload"))).toBe(false);
    await expectSelectionResult(beforeRemoval);
    // Removing the actual selected provider deterministically exercises the
    // warning even after Pi fixes #8810. Keep the existing guard until dismissal.
    await selectFixture();
    const beforeWarning = shell.dialog.showMessageBox.mock.calls.length;
    await rm(providerFile);
    let acknowledge!: () => void;
    const dismissed = new Promise<void>(resolve => { acknowledge = resolve; });
    shell.dialog.showMessageBox.mockImplementationOnce(async () => { await dismissed; return { response: 0 }; });
    const beforeSuccess = successes();
    const requested = requestReload();
    try {
      await vi.waitFor(() => expect(shell.dialog.showMessageBox).toHaveBeenCalledTimes(beforeWarning + 1));
      expect(await config()).not.toEqual(expectedConfig);
      await expectSelectionResult(beforeWarning);
      expect(successes()).toBe(beforeSuccess);
      await expect(call("sendMessage", threadId, { content: "Do not send before warning dismissal" })).rejects.toThrow("Thread resources are reloading");
      await expect(call("setModel", threadId, { provider: "reload-provider", modelId: "reload-model" })).rejects.toThrow("Thread resources are reloading");
    } finally { acknowledge(); await requested; await waitForReload(beforeSuccess); }
    expect((await call("getThread", threadId) as { messages: unknown[] }).messages).toEqual(prior.messages);
    await call("sendMessage", threadId, { content: "/menu-fixture" });
    expect((await call("getThread", threadId) as { metadata: { title: string } }).metadata.title).toBe("Menu fixture executed");
    const previous = call("setMenuThread", second) as Actions;
    expect(previous.items.some(i => i.command === "trusted-reload")).toBe(false);
  } finally {
    await rm(globalFile, { force: true });
    await rm(providerFile, { force: true });
    await rm(projectDir, { recursive: true, force: true });
    call("unsubscribe", "reload-test");
    call("setMenuThread", null);
    await call("deleteThread", threadId);
    await call("deleteThread", second);
  }
});

it("rejects reload during manual extension compaction and accepts it after completion", async () => {
  const { SessionManager } = await import("@earendil-works/pi-coding-agent");
  const agentDir = join(root, "agent");
  const sessionDir = join(agentDir, "sessions", "--" + workspace.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-") + "--");
  const saved = SessionManager.create(workspace, sessionDir);
  const usage = { input: 100, output: 20, cacheRead: 0, cacheWrite: 0, totalTokens: 120,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
  for (let i = 0; i < 5; i++) {
    saved.appendMessage({ role: "user", content: `Prompt ${i} ` + "old text ".repeat(2000), timestamp: Date.now() });
    saved.appendMessage({ role: "assistant", content: [{ type: "text", text: `Answer ${i} ` + "old answer ".repeat(2000) }],
      api: "openai-completions", provider: "compact-fixture", model: "fixture", usage, stopReason: "stop", timestamp: Date.now() });
  }
  saved.appendSessionInfo("Manual compaction fixture");
  const threadId = saved.getSessionId();
  const otherThread = (await call("createThread") as import("@assistant-ui/react-pi").PiThreadSnapshot).metadata.id;
  const extension = join(agentDir, "extensions", "compact-fixture.ts");
  await writeFile(extension, `export default function(pi) {
    pi.registerProvider("compact-fixture", { baseUrl: "http://127.0.0.1:1/v1", api: "openai-completions", apiKey: "fixture",
      models: [{ id: "fixture", name: "Fixture", reasoning: false, input: ["text"], contextWindow: 128000, maxTokens: 4096,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }] });
    pi.registerCommand("force-compact", { handler: async (_args, ctx) => ctx.compact() });
    pi.on("session_before_compact", async (event, ctx) => {
      if (!await ctx.ui.confirm("Compaction fixture", "Continue?", { timeout: 10000 })) return { cancel: true };
      return { compaction: { summary: "Fixture summary", firstKeptEntryId: event.preparation.firstKeptEntryId, tokensBefore: event.preparation.tokensBefore } };
    });
  }`);
  const snapshot = () => call("getThread", threadId) as Promise<import("@assistant-ui/react-pi").PiThreadSnapshot>;
  try {
    await call("subscribe", "compaction-test", threadId, { includeSnapshot: true });
    await call("setModel", threadId, { provider: "compact-fixture", modelId: "fixture" });
    call("setMenuThread", threadId);
    await call("sendMessage", threadId, { content: "/force-compact" });
    await vi.waitFor(async () => expect((await snapshot()).hostUiRequests?.[0]?.kind).toBe("confirm"));
    const pending = await snapshot();
    expect(pending.metadata).toMatchObject({ status: "running", compactionActive: true });
    // Even a direct command cannot evict a compacting session.
    await call("sendMessage", threadId, { content: "/reload" });
    expect(shell.notificationCreate).toHaveBeenCalledWith(expect.objectContaining({ body: "Thread is not idle. Wait for the current operation to finish." }));
    expect(shell.notificationCreate).not.toHaveBeenCalledWith(expect.objectContaining({ body: "Thread resources reloaded." }));
    expect((await snapshot()).hostUiRequests).toEqual(pending.hostUiRequests);
    expect((await snapshot()).metadata.compactionActive).toBe(true);
    await call("respondToHostUiRequest", threadId, { requestId: pending.hostUiRequests![0]!.id, confirmed: true });
    await vi.waitFor(async () => expect((await snapshot()).metadata).toMatchObject({ status: "idle", compactionActive: false }));
    expect((await snapshot()).messages.some(message => message.role === "compactionSummary")).toBe(true);
    await call("sendMessage", threadId, { content: "/reload" });
    await vi.waitFor(() => expect(shell.notificationCreate).toHaveBeenCalledWith(expect.objectContaining({ body: "Thread resources reloaded." })));
    expect((await snapshot()).messages.some(message => message.role === "compactionSummary")).toBe(true);
  } finally {
    const pending = (await snapshot()).hostUiRequests?.[0];
    if (pending) await call("respondToHostUiRequest", threadId, { requestId: pending.id, dismissed: true });
    call("unsubscribe", "compaction-test");
    call("setMenuThread", null);
    await call("deleteThread", threadId);
    await call("deleteThread", otherThread);
    await rm(extension, { force: true });
  }
});
