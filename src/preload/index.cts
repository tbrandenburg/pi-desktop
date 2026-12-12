import { contextBridge, ipcRenderer } from "electron";
import type { PiClient, PiClientEvent } from "@assistant-ui/react-pi" with { "resolution-mode": "import" };
import type { McpAppsBridge } from "../shared/mcp-apps.js" with { "resolution-mode": "import" };

// Experimental; the main process adds this launch argument only when opted in.
const mcpApps: McpAppsBridge | undefined = process.argv.includes("--pi-desktop-experimental-mcp-apps") ? {
  describe: (threadId, toolCallId) => ipcRenderer.invoke("pi:mcpApps:describe", { threadId, toolCallId }),
  loadResource: (threadId, toolCallId, uri) => ipcRenderer.invoke("pi:mcpApps:loadResource", { threadId, toolCallId, uri }),
  callTool: (threadId, toolCallId, url, name, args) => ipcRenderer.invoke("pi:mcpApps:callTool", { threadId, toolCallId, url, name, arguments: args }),
  release: (threadId, url) => ipcRenderer.invoke("pi:mcpApps:release", { threadId, url }),
} : undefined;

import type { DesktopActions, DesktopActionRequest } from "../shared/desktop-actions.js" with { "resolution-mode": "import" };

const invoke = <K extends Exclude<keyof PiClient, "subscribe">>(name: K) =>
  (...args: Parameters<PiClient[K]>): ReturnType<PiClient[K]> =>
    ipcRenderer.invoke("pi:" + name, ...args) as ReturnType<PiClient[K]>;

let nextSubscription = 0;
const client: PiClient = {
  listThreads: invoke("listThreads"),
  createThread: invoke("createThread"),
  getThread: invoke("getThread"),
  sendMessage: invoke("sendMessage"),
  cancelRun: invoke("cancelRun"),
  clearQueue: invoke("clearQueue"),
  getAvailableModels: invoke("getAvailableModels"),
  setModel: invoke("setModel"),
  setThinkingLevel: invoke("setThinkingLevel"),
  renameThread: invoke("renameThread"),
  archiveThread: invoke("archiveThread"),
  unarchiveThread: invoke("unarchiveThread"),
  deleteThread: invoke("deleteThread"),
  respondToHostUiRequest: invoke("respondToHostUiRequest"),
  subscribe(threadId, listener, options) {
    const key = String(++nextSubscription);
    let active = true;
    const receive = (_event: unknown, subscription: string, event: PiClientEvent) => {
      if (active && subscription === key) listener(event);
    };
    ipcRenderer.on("pi:event", receive);
    void ipcRenderer.invoke("pi:subscribe", key, threadId, options).catch((error: unknown) => {
      if (active) listener({ type: "error", error: String(error), threadId, seq: 0 });
    });
    return () => {
      if (!active) return;
      active = false;
      ipcRenderer.removeListener("pi:event", receive);
      void ipcRenderer.invoke("pi:unsubscribe", key).catch(console.error);
    };
  },
};
contextBridge.exposeInMainWorld("pi", {
  client,
  setMenuThread: (threadId: string | null): Promise<DesktopActions> => ipcRenderer.invoke("pi:setMenuThread", threadId),
  onDesktopActions: (listener: (actions: DesktopActions) => void) => {
    const receive = (_event: unknown, actions: DesktopActions) => listener(actions);
    ipcRenderer.on("pi:desktopActions", receive);
    return () => { ipcRenderer.removeListener("pi:desktopActions", receive); };
  },
  runExtensionAction: (request: DesktopActionRequest): Promise<void> => ipcRenderer.invoke("pi:runExtensionAction", request),
  openNativeApp: (threadId: string, version: number) => ipcRenderer.invoke("pi:openNativeApp", { threadId, version }),
  callNativeAppTool: (threadId: string, url: string, name: string, args: string) =>
    ipcRenderer.invoke("pi:callNativeAppTool", { threadId, url, name, args }),
  releaseNativeApp: (threadId: string, url: string) => ipcRenderer.invoke("pi:releaseNativeApp", { threadId, url }),
  workspace: () => ipcRenderer.invoke("pi:workspace"),
  version: () => ipcRenderer.invoke("pi:version"),
  appName: () => ipcRenderer.invoke("pi:appName"),
  onManageApiKeys: (listener: () => void) => {
    const receive = () => listener();
    ipcRenderer.on("pi:manageApiKeys", receive);
    return () => { ipcRenderer.removeListener("pi:manageApiKeys", receive); };
  },
  listProviderAuth: () => ipcRenderer.invoke("pi:listProviderAuth"),
  saveApiKey: (providerId: string, key: string) => ipcRenderer.invoke("pi:saveApiKey", providerId, key),
  removeApiKey: (providerId: string) => ipcRenderer.invoke("pi:removeApiKey", providerId),
  ...(mcpApps ? { mcpApps } : {}),
});
