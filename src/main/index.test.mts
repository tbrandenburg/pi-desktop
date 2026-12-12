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
    mainFrame: frame, send: vi.fn(), on: vi.fn(), setWindowOpenHandler: vi.fn(),
    session: { setPermissionRequestHandler: vi.fn(), setPermissionCheckHandler: vi.fn() },
  };
  const win = { webContents: contents, once: vi.fn(), show: vi.fn(), loadFile: vi.fn(async (_path: string) => {}), isDestroyed: () => false };
  return {
    handlers, frame, contents, win,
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
  Menu: shell.menu, nativeTheme: shell.nativeTheme, shell: shell.external,
}));

let root: string;
let workspace: string;
let other: string;
let originalArgv: string[];
let windowOptions: unknown;
let denyWindow: () => unknown;
let navigate: (event: unknown) => void;
let permissionRequest: (...args: unknown[]) => void;
let permissionCheck: () => boolean;
let menuTemplate: unknown;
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
    pi.registerCommand("menu-fixture", { handler: async () => pi.setSessionName("Menu fixture executed") });
    pi.registerCommand("sidebar-fixture", { handler: async () => pi.setSessionName("Sidebar fixture executed") });
    pi.registerCommand("composer-fixture", { handler: async () => pi.setSessionName("Composer fixture executed") });
    pi.on("session_start", (_event, ctx) => {
      pi.events.emit("pi-desktop:menu", { label: ctx.sessionManager.getSessionId(), command: "menu-fixture" });
      pi.events.emit("pi-desktop:menu", { label: "Duplicate", command: "menu-fixture" });
      pi.events.emit("pi-desktop:menu", { label: "Missing", command: "missing" });
      pi.events.emit("pi-desktop:menu", { label: "", command: "menu-fixture" });
      pi.events.emit("pi-desktop:menu", { label: "Sidebar " + ctx.sessionManager.getSessionId(), command: "sidebar-fixture", location: "sidebar" });
      pi.events.emit("pi-desktop:menu", { label: "Composer", command: "composer-fixture", location: "composer" });
      pi.events.emit("pi-desktop:menu", { label: "Invalid location", command: "missing", location: "header" });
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
  permissionRequest = shell.contents.session.setPermissionRequestHandler.mock.calls[0]![0];
  permissionCheck = shell.contents.session.setPermissionCheckHandler.mock.calls[0]![0];
  menuTemplate = shell.menu.buildFromTemplate.mock.calls[0]![0];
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
});

it("relaunches only after native workspace selection and explicit confirmation", async () => {
  const template = menuTemplate as Array<{ label?: string; submenu?: Array<{ label?: string; click?: () => Promise<void> }> }>;
  const open = template.find(item => item.label === "File")!.submenu!.find(item => item.label === "Open Workspace…")!.click!;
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
    ["/reload", "Restart pi-desktop to reload agent resources."],
    ["/quit", "Close pi-desktop to exit."],
    ["/exit", "Close pi-desktop to exit."],
    ["/model provider/model", "/model is not supported in pi-desktop."],
    ["/share", "/share is not supported in pi-desktop."],
  ]) {
    await expect(call("sendMessage", id, { content: command })).rejects.toThrow(notice);
  }
  expect(await call("getThread", id)).toEqual(before);
  await expect(call("createThread", { initialMessage: { content: "/reload" } }))
    .rejects.toThrow("Restart pi-desktop to reload agent resources.");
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
    expect(shell.external.openExternal).toHaveBeenLastCalledWith("https://github.com/earendil-works/pi/blob/v1.7.0/packages/coding-agent/docs/" + file);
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

it("publishes only selected session actions and guards renderer invocations", async () => {
  type Snapshot = import("../shared/desktop-actions.js").DesktopActions;
  const a = (await call("createThread") as { metadata: { id: string } }).metadata.id;
  const b = (await call("createThread") as { metadata: { id: string } }).metadata.id;
  const first = call("setMenuThread", a) as Snapshot;
  expect(first).toMatchObject({ threadId: a, items: [
    { label: "Sidebar " + a, command: "sidebar-fixture", location: "sidebar", enabled: true },
    { label: "Composer", command: "composer-fixture", location: "composer", enabled: true },
  ] });
  expect(first.items).toHaveLength(2);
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
  expect((call("setMenuThread", null) as Snapshot).items).toEqual([]);
  await call("deleteThread", b);
});
