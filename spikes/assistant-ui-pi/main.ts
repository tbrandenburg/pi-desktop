import { app, BrowserWindow, dialog, ipcMain, type IpcMainInvokeEvent } from "electron";
import { realpath } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createPiNodeClient, getPiThreadSupervisor, type PiClient } from "@assistant-ui/react-pi/node";
import { z } from "zod";

// Electron emits ready after the ESM entry module has finished evaluating.
// Do not await whenReady at module scope: that creates a startup deadlock.
console.info("Adapter proof: main module loaded");
void app.whenReady().then(async () => {
  console.info("Adapter proof: Electron ready");
  const selected = process.env.PI_POC_WORKSPACE ??
    (await dialog.showOpenDialog({ properties: ["openDirectory"] })).filePaths[0];
  if (!selected) {
    app.quit();
    return;
  }
  await start(await realpath(selected));
}).catch((error: unknown) => {
  console.error("Adapter proof: startup failed", error);
  app.exit(1);
});

async function start(workspace: string) {
  const agentDir = process.env.PI_CODING_AGENT_DIR;
  const pi = createPiNodeClient({ workspacePath: workspace, ...(agentDir ? { agentDir } : {}) });
  const here = dirname(fileURLToPath(import.meta.url));
  const entry = join(here, "../dist/index.html");
  const win = new BrowserWindow({
    width: 1100, height: 760,
    webPreferences: {
      preload: join(here, "preload.cjs"),
      contextIsolation: true, sandbox: true, nodeIntegration: false,
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  win.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));

  const assertSender = (event: IpcMainInvokeEvent) => {
    if (event.sender !== win.webContents ||
        event.senderFrame !== win.webContents.mainFrame ||
        event.senderFrame.url !== pathToFileURL(entry).href) {
      throw new Error("Untrusted IPC sender");
    }
  };
  const id = z.string().min(1);
  const scope = z.object({ workspacePath: z.string().optional() });
  const send = z.object({
    content: z.string(),
    streamingBehavior: z.enum(["followUp", "steer"]).optional(),
  }).strict();
  const response = z.union([
    z.object({ requestId: id, confirmed: z.boolean() }).strict(),
    z.object({ requestId: id, value: z.string() }).strict(),
    z.object({ requestId: id, dismissed: z.literal(true) }).strict(),
  ]);
  const checkWorkspace = (requested?: string) => {
    if (requested !== undefined && requested !== workspace) {
      throw new Error("Workspace not selected by the host");
    }
  };
  // The upstream singleton deliberately resolves thread IDs across workspaces.
  // Never authorize a thread from a renderer-provided ID alone. The extra
  // snapshot check also handles colliding workspace-directory encodings.
  const created = new Set<string>();
  const list = async (includeArchived = false) =>
    (await pi.listThreads({ workspacePath: workspace, includeArchived }))
      .filter((thread) => thread.workspacePath === workspace);
  const owned = async (raw: unknown) => {
    const threadId = id.parse(raw);
    if (!created.has(threadId) && !(await list(true)).some((t) => t.id === threadId)) {
      throw new Error("Thread not in selected workspace");
    }
    const snapshot = await pi.getThread(threadId);
    if (snapshot.metadata.workspacePath !== workspace) {
      throw new Error("Thread not in selected workspace");
    }
    return snapshot;
  };
  const guard = async <T>(threadId: string, operation: () => Promise<T>) => {
    await owned(threadId);
    return operation();
  };

  const handlers: Omit<PiClient, "subscribe"> = {
    listThreads: async (input) => {
      const parsed = scope.extend({ includeArchived: z.boolean().optional() }).strict().optional().parse(input);
      checkWorkspace(parsed?.workspacePath);
      return list(parsed?.includeArchived);
    },
    createThread: async (input) => {
      const parsed = scope.extend({ title: z.string().optional(), initialMessage: send.optional() }).strict().optional().parse(input);
      checkWorkspace(parsed?.workspacePath);
      const snapshot = await pi.createThread({ ...parsed, workspacePath: workspace });
      if (snapshot.metadata.workspacePath !== workspace) throw new Error("Unexpected session workspace");
      created.add(snapshot.metadata.id);
      return snapshot;
    },
    getThread: owned,
    sendMessage: (threadId, input) => guard(threadId, () => pi.sendMessage(threadId, send.parse(input))),
    cancelRun: (threadId) => guard(threadId, () => pi.cancelRun(threadId)),
    clearQueue: (threadId) => guard(threadId, () => pi.clearQueue(threadId)),
    getAvailableModels: async (input) => {
      const parsed = scope.extend({ threadId: id.optional() }).strict().optional().parse(input);
      checkWorkspace(parsed?.workspacePath);
      if (parsed?.threadId) await owned(parsed.threadId);
      return pi.getAvailableModels(parsed?.threadId ? { threadId: parsed.threadId } : undefined);
    },
    setModel: (threadId, input) => guard(threadId, () =>
      pi.setModel(threadId, z.object({ provider: id, modelId: id }).strict().parse(input))),
    setThinkingLevel: (threadId, level) => guard(threadId, () =>
      pi.setThinkingLevel(threadId, z.enum(["off", "minimal", "low", "medium", "high", "xhigh"]).parse(level))),
    renameThread: (threadId, title) => guard(threadId, () => pi.renameThread(threadId, z.string().parse(title))),
    archiveThread: (threadId) => guard(threadId, () => pi.archiveThread(threadId)),
    unarchiveThread: (threadId) => guard(threadId, () => pi.unarchiveThread(threadId)),
    deleteThread: async (threadId) => {
      await guard(threadId, () => pi.deleteThread(threadId));
      created.delete(threadId);
    },
    respondToHostUiRequest: (threadId, answer) => guard(threadId, () =>
      pi.respondToHostUiRequest(threadId, response.parse(answer))),
  };
  // Explicit PiClient method allowlist, not a general-purpose invoke bridge.
  for (const [name, handler] of Object.entries(handlers)) {
    ipcMain.handle("pi:" + name, (event, ...args: unknown[]) => {
      assertSender(event);
      return (handler as (...args: unknown[]) => unknown)(...args);
    });
  }
  ipcMain.handle("pi:workspace", (event) => { assertSender(event); return workspace; });

  const subscriptions = new Map<string, { stop?: () => void }>();
  const unsubscribe = (key: string) => {
    subscriptions.get(key)?.stop?.();
    subscriptions.delete(key);
  };
  const clearSubscriptions = () => {
    for (const key of subscriptions.keys()) unsubscribe(key);
  };
  ipcMain.handle("pi:subscribe", async (event, rawKey, threadId, options) => {
    assertSender(event);
    const key = id.parse(rawKey);
    const parsed = z.object({ includeSnapshot: z.boolean().optional() }).strict().optional().parse(options);
    if (subscriptions.has(key)) throw new Error("Duplicate subscription");
    const record: { stop?: () => void } = {};
    subscriptions.set(key, record);
    try {
      await owned(threadId);
      if (subscriptions.get(key) !== record) return; // unsubscribed during authorization
      record.stop = pi.subscribe(threadId, (value) => {
        if (subscriptions.get(key) === record && !win.isDestroyed()) {
          win.webContents.send("pi:event", key, value);
        }
      }, parsed);
    } catch (error) {
      if (subscriptions.get(key) === record) unsubscribe(key);
      throw error;
    }
  });
  ipcMain.handle("pi:unsubscribe", (event, key) => {
    assertSender(event);
    unsubscribe(id.parse(key));
  });
  win.webContents.on("did-start-loading", clearSubscriptions);
  win.webContents.on("render-process-gone", clearSubscriptions);
  win.webContents.on("destroyed", clearSubscriptions);
  app.on("window-all-closed", () => app.quit());
  app.once("before-quit", () => {
    clearSubscriptions();
    void getPiThreadSupervisor().dispose();
  });
  win.webContents.on("preload-error", (_event, _path, error) => console.error("Adapter proof: preload failed", error));
  win.webContents.on("did-fail-load", (_event, code, description) => console.error("Adapter proof: load failed", code, description));
  win.webContents.on("render-process-gone", (_event, details) => console.error("Adapter proof: renderer exited", details.reason, details.exitCode));
  await win.loadFile(entry);
  console.info("Adapter proof: renderer document loaded");
}
