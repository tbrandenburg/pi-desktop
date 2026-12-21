import { AsyncLocalStorage } from "node:async_hooks";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, Notification, protocol, shell, type IpcMainInvokeEvent, type OpenDialogOptions } from "electron";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { z } from "zod";
import { seedBundledProfile } from "./bundled-profile.mjs";
import { createWorkspaceHandlers, guardUnsupportedCommands } from "./workspace-client.mjs";
import { createThreadSubscriptions } from "./thread-subscriptions.mjs";
import { createDesktopMenu, type ThreadResources } from "./desktop-menu.mjs";
import { createLiveUiExtension } from "./live-ui.mjs";
import { actionLocations } from "../shared/desktop-actions.js";
import { APP_SCHEME } from "../shared/native-apps.js";
import { configureUserData } from "./user-data.mjs";

import { readPreferences, writePreferences, type Preferences } from "./preferences.mjs";
import { canonicalDirectory, selectWorkspace } from "./workspace-selection.mjs";
import { showSecurityNotice, piSecurityGuide, piSettingsGuide, piIsolationGuide } from "./security-notice.mjs";

const workspaceDialogOptions: OpenDialogOptions = {
  title: "Select Workspace",
  buttonLabel: "Select Workspace",
  message: "Select a folder to use as your workspace.",
  properties: ["openDirectory"],
};

// Electron ESM must finish evaluating before the ready event is emitted.
export const startup = (async () => {
  protocol.registerSchemesAsPrivileged([{ scheme: APP_SCHEME, privileges: { standard: true, secure: true } }]);
  configureUserData(app);
  await app.whenReady();
  const userData = app.getPath("userData");
  let preferences = readPreferences(userData);
  nativeTheme.themeSource = preferences.theme ?? "system";
  const save = (update: Preferences) => {
    preferences = { ...preferences, ...update };
    try { writePreferences(userData, preferences); }
    catch (error) { console.warn("Could not save desktop preferences", error); }
  };
  if (preferences.dismissSecurityNotice !== true) {
    const decision = await showSecurityNotice(app.getName(), options => dialog.showMessageBox(options), url => shell.openExternal(url));
    if (decision === "quit") { app.quit(); return; }
    if (decision === "dismiss") save({ dismissSecurityNotice: true });
  }
  // Electron launch switches can precede the workspace positional argument.
  const arg = process.argv.slice(app.isPackaged ? 1 : 2).find(value => !value.startsWith("-"));
  const workspace = await selectWorkspace(arg, preferences.lastWorkspace, async () => {
    const picked = await dialog.showOpenDialog(workspaceDialogOptions);
    return picked.canceled ? undefined : picked.filePaths[0];
  });
  if (!workspace) { app.quit(); return; }
  await start(workspace, save);
  // Remember only a workspace that passed validation, trust and window loading.
  save({ lastWorkspace: workspace });
})().catch((error: unknown) => {
  console.error("pi-desktop startup failed", error);
  app.exit(1);
});

async function start(workspace: string, save: (update: Preferences) => void) {
  // Set the native profile before importing Pi or its adapter; SDK modules may
  // resolve profile paths at import time. Explicit profiles are never seeded.
  if (app.isPackaged && !process.env.PI_CODING_AGENT_DIR) {
    const bundled = seedBundledProfile(process.resourcesPath, app.getPath("userData"));
    if (bundled) process.env.PI_CODING_AGENT_DIR = bundled;
  }
  const { getAgentDir, SettingsManager, DefaultResourceLoader, createCodemodeExtension,
    createToolSearchExtension, createMcpExtension } = await import("@earendil-works/pi-coding-agent");
  const { createPiNodeClient, getPiThreadSupervisor } = await import("@assistant-ui/react-pi/node");
  const { resolveWorkspaceTrust } = await import("./project-trust.mjs");
  const agentDir = getAgentDir();
  const projectTrusted = await resolveWorkspaceTrust(workspace, agentDir, async () => {
    const { response } = await dialog.showMessageBox({
      type: "warning", title: "Trust workspace?",
      message: "Allow project-local Pi resources?",
      detail: workspace + "\n\nTrust allows Pi to load project settings, install configured packages and execute local extensions with your OS permissions. Only trust folders you know.",
      buttons: ["Trust workspace", "Do not trust"], defaultId: 1, cancelId: 1,
    });
    return response === 0;
  });
  let refreshMenu = () => {};
  let refreshActions = () => {};
  const desktopMenu = createDesktopMenu(() => { refreshMenu(); refreshActions(); }, ({ message, type }) => {
    try {
      if (Notification.isSupported()) {
        new Notification({ title: app.getName() + (type === "info" ? "" : " — " + type), body: message }).show();
      }
    } catch { console.warn("Could not display extension notification"); }
  });
  protocol.handle(APP_SCHEME, request => desktopMenu.appFrames.serve(request.url));
  // configureSession has no thread ID. Only the explicit subscription reopen
  // can claim its previous loader, once, before any extension code runs.
  const reopening = new AsyncLocalStorage<{ resources?: ThreadResources } | "shutdown">();
  let invalidating: { ready: Promise<void>; release: () => void } | undefined;
  const pi = createPiNodeClient({
    workspacePath: workspace, agentDir,
    configureSession: async ({ cwd, signal }) => {
      const scope = reopening.getStore();
      if (scope !== "shutdown" && scope?.resources) {
        const resources = scope.resources;
        delete scope.resources;
        if (cwd !== workspace) throw new Error("Unexpected reload workspace");
        resources.signal = signal;
        // Pi invalidates cached factories synchronously on a subsequent reload.
        // Release cold opens before awaiting any extension initialization.
        const loaded = resources.resourceLoader.reload();
        invalidating?.release();
        invalidating = undefined;
        await loaded;
        return { settingsManager: resources.settingsManager, resourceLoader: resources.resourceLoader };
      }
      if (invalidating) {
        if (scope === "shutdown") throw new Error("Cannot open a session during extension shutdown");
        await invalidating.ready;
      }
      const settingsManager = SettingsManager.create(cwd, agentDir, {
        projectTrusted: cwd === workspace && projectTrusted,
      });
      // SDK sessions do not load the CLI's built-ins. Register them using
      // Pi's native names so settings and replacement extensions still apply.
      const resourceLoader = new DefaultResourceLoader({
        cwd, agentDir, settingsManager,
        extensionFactories: [
          { name: "codemode", factory: createCodemodeExtension(), builtin: true, replaceable: true },
          { name: "tool-search", factory: createToolSearchExtension(), builtin: true, replaceable: true },
          { name: "mcp", factory: createMcpExtension(), builtin: true, replaceable: true },
          guardUnsupportedCommands,
          ...(cwd === workspace ? [(api: ExtensionAPI) => desktopMenu.factory(api, resources),
            { name: "live-ui", factory: createLiveUiExtension(desktopMenu.runLiveUi), builtin: true, replaceable: true },
          ] : []),
        ],
      });
      const resources = { settingsManager, resourceLoader, signal };
      await resourceLoader.reload();
      return { settingsManager, resourceLoader };
    },
  });
  const here = dirname(fileURLToPath(import.meta.url));
  const entry = join(here, "../../dist-renderer/index.html");
  const win = new BrowserWindow({
    title: app.getName(), width: 1100, height: 760,
    show: false, backgroundColor: nativeTheme.shouldUseDarkColors ? "#09090b" : "#ffffff",
    webPreferences: {
      preload: join(here, "../preload/index.cjs"),
      contextIsolation: true, sandbox: true, nodeIntegration: false,
    },
  });
  refreshActions = () => {
    if (!win.isDestroyed()) win.webContents.send("pi:desktopActions", desktopMenu.actions());
  };
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  // Initial parent-driven iframe load is allowed; a guest document cannot navigate itself.
  win.webContents.on("will-frame-navigate", details => {
    if (details.frame?.url.startsWith(APP_SCHEME + ":") || details.initiator?.url.startsWith(APP_SCHEME + ":")) {
      if (details.frame?.url) desktopMenu.revokeAppDocument(details.frame.url);
      if (details.initiator?.url) desktopMenu.revokeAppDocument(details.initiator.url);
      details.preventDefault();
    }
  });
  win.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  win.webContents.session.setPermissionCheckHandler(() => false);
  const assertSender = (event: IpcMainInvokeEvent) => {
    if (event.sender !== win.webContents ||
        event.senderFrame !== win.webContents.mainFrame ||
        event.senderFrame.url !== pathToFileURL(entry).href) {
      throw new Error("Untrusted IPC sender");
    }
  };
  const id = z.string().min(1);
  const { handlers, guard, reload, cancelAll, executeMenuCommand } = createWorkspaceHandlers(pi, workspace);
  const deleteThread = handlers.deleteThread;
  handlers.deleteThread = async threadId => {
    await deleteThread(threadId);
    desktopMenu.remove(threadId);
  };
  // Explicit PiClient method allowlist, not a general-purpose invoke bridge.
  for (const [name, handler] of Object.entries(handlers)) {
    ipcMain.handle("pi:" + name, (event, ...args: unknown[]) => {
      assertSender(event);
      return (handler as (...args: unknown[]) => unknown)(...args);
    });
  }
  ipcMain.handle("pi:setMenuThread", (event, raw) => {
    assertSender(event);
    desktopMenu.select(id.nullable().parse(raw));
    return desktopMenu.actions();
  });
  const actionRequest = z.object({ threadId: id, revision: z.number().int().nonnegative(),
    command: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/), location: z.enum(actionLocations),
    widgetId: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/).optional() }).strict();
  ipcMain.handle("pi:runExtensionAction", (event, raw) => {
    assertSender(event);
    const request = actionRequest.parse(raw);
    return desktopMenu.runAction(request, async (threadId, command, available) => {
      try { await executeMenuCommand(threadId, command, available); }
      catch { throw new Error("Could not execute extension command."); }
    });
  });
  const appFrame = z.object({ threadId: id.max(256), url: z.string().max(256) }).strict();
  ipcMain.handle("pi:openNativeApp", async (event, raw) => {
    assertSender(event);
    const request = z.object({ threadId: id.max(256), version: z.number().int().positive() }).strict().parse(raw);
    const ticket = desktopMenu.beginOpenApp(request.threadId, request.version);
    // session_start can publish fresh apps before the reopened session is ready.
    // Keep the original ticket so selection, navigation and replacement still revoke it.
    if (reloadFlight?.threadId === request.threadId) await reloadFlight.promise.catch(() => {});
    return guard(request.threadId, async () => desktopMenu.openApp(request.threadId, request.version, ticket));
  });
  ipcMain.handle("pi:callNativeAppTool", async (event, raw) => {
    assertSender(event);
    const request = appFrame.extend({ name: id.max(128), args: z.string().max(16384) }).strict().parse(raw);
    return guard(request.threadId, () => desktopMenu.callApp(request.threadId, request.url, request.name, request.args));
  });
  ipcMain.handle("pi:releaseNativeApp", (event, raw) => {
    assertSender(event);
    const { threadId, url } = appFrame.parse(raw);
    // Release only an exact matching mounted lease; never look up or open another session.
    desktopMenu.releaseApp(threadId, url);
  });
  ipcMain.handle("pi:workspace", (event) => { assertSender(event); return workspace; });
  // Load Pi-backed credential management only after the active profile is set.
  const { createApiKeyBridge } = await import("./api-keys.mjs");
  const auth = createApiKeyBridge(agentDir);
  const authProvider = z.string().min(1).max(256);
  const authKey = z.string().min(1).max(16384);
  const authOperation = async <T,>(operation: () => Promise<T>) => {
    // Never propagate provider errors or credential material across IPC.
    try { return await operation(); }
    catch { throw new Error("Could not manage API key. Check the provider configuration and try again."); }
  };
  ipcMain.handle("pi:listProviderAuth", event => {
    assertSender(event);
    return authOperation(() => auth.listProviderAuth());
  });
  ipcMain.handle("pi:saveApiKey", (event, provider, key) => {
    assertSender(event);
    return authOperation(() => auth.saveApiKey(authProvider.parse(provider), authKey.parse(key)));
  });
  ipcMain.handle("pi:removeApiKey", (event, provider) => {
    assertSender(event);
    return authOperation(() => auth.removeApiKey(authProvider.parse(provider)));
  });

  const subscriptions = createThreadSubscriptions(pi, (key, value) => {
    if (value.type === "compaction_start" || value.type === "compaction_end") desktopMenu.refresh(value.threadId);
    if (!win.isDestroyed()) win.webContents.send("pi:event", key, value);
  });
  let reloadFlight: { threadId: string; promise: Promise<void> } | undefined;
  let quitting = false;
  const clearSubscriptions = () => {
    desktopMenu.select(null);
    subscriptions.clear();
  };
  ipcMain.handle("pi:subscribe", async (event, rawKey, rawThreadId, options) => {
    assertSender(event);
    const key = id.parse(rawKey);
    const threadId = id.parse(rawThreadId);
    const parsed = z.object({ includeSnapshot: z.boolean().optional() }).strict().optional().parse(options);
    await subscriptions.subscribe(key, threadId, parsed, async attach => {
      if (reloadFlight?.threadId === threadId) await reloadFlight.promise.catch(() => {});
      await guard(threadId, async () => attach());
    });
  });
  ipcMain.handle("pi:unsubscribe", (event, key) => {
    assertSender(event);
    subscriptions.unsubscribe(id.parse(key));
  });
  const reloadSelectedThread = async () => {
    const threadId = desktopMenu.actions().threadId;
    if (!threadId || reloadFlight || quitting) return;
    let selectionFailed = false;
    const promise = reload(threadId, async ({ metadata: { config: previous } }) => {
      const resources = desktopMenu.resources(threadId);
      if (!resources) throw new Error("No live thread resources");
      const scope: { resources?: ThreadResources } = { resources };
      let release!: () => void;
      const ready = new Promise<void>(resolve => { release = resolve; });
      invalidating = { ready, release };
      try {
        await subscriptions.reload(threadId,
          () => reopening.run("shutdown", () => getPiThreadSupervisor().evictThread(threadId)),
          () => desktopMenu.remove(threadId), async open => {
            await reopening.run(scope, open);
            // Pi resolves persisted models before extension providers register on cold open.
            // Restore a previously selected model through the public adapter before reattaching snapshots.
            if (!previous?.provider || !previous.modelId || (previous.provider === "unknown" && previous.modelId === "unknown")) return;
            try {
              const current = (await pi.getThread(threadId)).metadata.config;
              const changed = current?.provider !== previous.provider || current?.modelId !== previous.modelId;
              if (changed) await pi.setModel(threadId, { provider: previous.provider, modelId: previous.modelId });
              if (previous.thinkingLevel !== undefined && (changed || current?.thinkingLevel !== previous.thinkingLevel)) {
                await pi.setThinkingLevel(threadId, z.enum(["off", "minimal", "low", "medium", "high", "xhigh"]).parse(previous.thinkingLevel));
              }
              const restored = (await pi.getThread(threadId)).metadata.config;
              selectionFailed = restored?.provider !== previous.provider || restored?.modelId !== previous.modelId
                || (previous.thinkingLevel !== undefined && restored?.thinkingLevel !== previous.thinkingLevel);
            } catch { selectionFailed = true; }
          });
        if (selectionFailed) throw new Error("Model selection could not be restored");
        // Pi reports extension failures as diagnostics. Keep the recovered
        // session attached so the user can fix the file and retry.
        if (desktopMenu.resources(threadId) !== resources || resources.resourceLoader.getExtensions().errors.length) {
          throw new Error("Extension load failed");
        }
      } finally {
        delete scope.resources;
        invalidating?.release();
        invalidating = undefined;
      }
    });
    reloadFlight = { threadId, promise };
    refreshMenu();
    try { await promise; }
    catch {
      if (!quitting && !win.isDestroyed()) await dialog.showMessageBox(win, {
        type: "error", message: "Could not reload thread resources.",
        detail: selectionFailed ? "The previous model or thinking level could not be restored. Check the model selection before continuing."
          : "Check for extension errors and try again on an idle, saved thread with no pending work.",
      });
    } finally {
      reloadFlight = undefined;
      if (!quitting) refreshMenu();
    }
  };
  // A guest iframe load also emits did-start-loading. Only a new main
  // document invalidates renderer subscriptions and mounted app leases.
  win.webContents.on("did-start-navigation", details => {
    if (details.isSameDocument) return;
    if (details.isMainFrame) clearSubscriptions();
    // Revoke at navigation start (including reload) before a replacement document
    // can reuse its WindowProxy or receive an outstanding handler result.
    else if (details.frame?.url.startsWith(APP_SCHEME + ":")) desktopMenu.revokeAppDocument(details.frame.url);
  });
  win.webContents.on("render-process-gone", clearSubscriptions);
  win.webContents.on("destroyed", clearSubscriptions);

  ipcMain.handle("pi:version", (event) => { assertSender(event); return app.getVersion(); });
  ipcMain.handle("pi:appName", (event) => { assertSender(event); return app.getName(); });

  // One workspace per process. Native selection, never an arbitrary renderer path.
  refreshMenu = () => Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === "darwin" ? [{ role: "appMenu" as const }] : []),
    { label: "File", submenu: [
      { label: "Open Workspace…", accelerator: "CmdOrCtrl+O", click: async () => {
        const picked = await dialog.showOpenDialog(win, workspaceDialogOptions);
        if (picked.canceled) return;
        const next = await canonicalDirectory(picked.filePaths[0]);
        if (!next || next === workspace) return;
        const confirm = await dialog.showMessageBox(win, {
          type: "question", buttons: ["Switch workspace", "Cancel"], defaultId: 1, cancelId: 1,
          message: "Switch workspace? Active runs in this window will stop.",
        });
        if (confirm.response !== 0) return;
        app.relaunch({ args: app.isPackaged ? [next] : [app.getAppPath(), next] });
        app.quit();
      }},
      { label: "Reload Thread Resources", enabled: !reloadFlight && desktopMenu.canReload(), click: reloadSelectedThread },
      { label: "Manage API keys…", click: () => {
        if (!win.isDestroyed()) win.webContents.send("pi:manageApiKeys");
      }},
      { type: "separator" },
      { role: "quit" },
    ]},
    { role: "editMenu" },
    { label: "View", submenu: [
      { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" },
      { type: "separator" },
      { label: "Appearance", submenu: (["system", "light", "dark"] as const).map(theme => ({
        label: theme[0]!.toUpperCase() + theme.slice(1),
        type: "radio" as const,
        checked: nativeTheme.themeSource === theme,
        click: () => {
          nativeTheme.themeSource = theme;
          save({ theme });
        },
      })) },
      { type: "separator" }, { role: "togglefullscreen" },
    ] },
    ...desktopMenu.menu(async (threadId, command, available) => {
      try { await executeMenuCommand(threadId, command, available); }
      catch {
        if (!win.isDestroyed()) await dialog.showMessageBox(win, {
          type: "error", message: "Could not execute extension command.",
        });
      }
    }),
    { role: "help", submenu: [
      { label: "Pi security guide", click: () => { void shell.openExternal(piSecurityGuide).catch(console.error); } },
      { label: "Pi settings", click: () => { void shell.openExternal(piSettingsGuide).catch(console.error); } },
      { label: "Pi sandboxing and isolation", click: () => { void shell.openExternal(piIsolationGuide).catch(console.error); } },
      { type: "separator" },
      { label: "Reset security warning", click: () => save({ dismissSecurityNotice: false }) },
    ] },
  ]));
  refreshMenu();
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", (event) => {
    if (quitting) return;
    event.preventDefault();
    quitting = true;
    clearSubscriptions();
    void Promise.resolve(reloadFlight?.promise).catch(() => {})
      .then(cancelAll).catch(console.error)
      .then(() => getPiThreadSupervisor().dispose())
      .catch(console.error).finally(() => app.quit());
  });
  win.webContents.on("preload-error", (_event, _path, error) => console.error("Preload failed", error));
  win.webContents.on("did-fail-load", (_event, code, description) => console.error("Renderer load failed", code, description));
  win.once("ready-to-show", () => win.show());
  await win.loadFile(entry);
}
