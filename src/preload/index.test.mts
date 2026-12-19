import { beforeAll, expect, it, vi } from "vitest";
import type { PiClient, PiClientEvent } from "@assistant-ui/react-pi";

// Only Electron's transport is a test double. Exercise the actual preload.
const transport = vi.hoisted(() => ({
  expose: vi.fn(), invoke: vi.fn(async (..._args: unknown[]) => undefined),
  on: vi.fn(), removeListener: vi.fn(),
}));
vi.mock("electron", () => ({
  contextBridge: { exposeInMainWorld: transport.expose },
  ipcRenderer: { invoke: transport.invoke, on: transport.on, removeListener: transport.removeListener },
}));
import type { ApiKeyMenuBridge } from "../shared/api-keys.js" with { "resolution-mode": "import" };
import type { DesktopActionBridge } from "../shared/desktop-actions.js" with { "resolution-mode": "import" };
import type { NativeAppBridge } from "../shared/native-apps.js" with { "resolution-mode": "import" };
let bridge: ApiKeyMenuBridge & DesktopActionBridge & NativeAppBridge & { client: PiClient; workspace(): Promise<string>; version(): Promise<string>; appName(): Promise<string> };
beforeAll(async () => {
  await import("./index.cjs");
  expect(transport.expose).toHaveBeenCalledTimes(1);
  expect(transport.expose.mock.calls[0]![0]).toBe("pi");
  bridge = transport.expose.mock.calls[0]![1];
});

it("exposes only the named bridge, never arbitrary IPC or Node access", async () => {
  expect(Object.keys(bridge).sort()).toEqual(["appName", "callNativeAppTool", "client", "listProviderAuth", "onDesktopActions", "onManageApiKeys", "openNativeApp", "releaseNativeApp", "removeApiKey", "runExtensionAction", "saveApiKey", "setMenuThread", "version", "workspace"]);
  expect(Object.keys(bridge.client).sort()).toEqual([
    "archiveThread", "cancelRun", "clearQueue", "createThread", "deleteThread", "getAvailableModels",
    "getThread", "listThreads", "renameThread", "respondToHostUiRequest", "sendMessage",
    "setModel", "setThinkingLevel", "subscribe", "unarchiveThread",
  ]);
  await bridge.client.sendMessage("local-id", { content: "fixture" });
  await bridge.workspace();
  await bridge.version();
  await bridge.appName();
  expect(transport.invoke.mock.calls.slice(-4)).toEqual([
    ["pi:sendMessage", "local-id", { content: "fixture" }], ["pi:workspace"], ["pi:version"], ["pi:appName"],
  ]);
});

it("isolates subscription events and removes the listener exactly once", async () => {
  const first = vi.fn(), second = vi.fn();
  const a = bridge.client.subscribe("local-id", first);
  const b = bridge.client.subscribe("other-id", second, { includeSnapshot: false });
  const key = transport.invoke.mock.calls.at(-2)![1];
  const key2 = transport.invoke.mock.calls.at(-1)![1];
  expect(key).not.toBe(key2);
  const event: PiClientEvent = { type: "error", error: "fixture", threadId: "local-id", seq: 1 };
  const receive = transport.on.mock.calls.at(-2)![1];
  const receive2 = transport.on.mock.calls.at(-1)![1];
  receive({}, key, event); receive2({}, key, event);
  expect(first).toHaveBeenCalledWith(event);
  expect(second).not.toHaveBeenCalled();
  a(); a();
  receive({}, key, event);
  expect(first).toHaveBeenCalledTimes(1);
  expect(transport.removeListener).toHaveBeenCalledTimes(1);
  expect(transport.removeListener).toHaveBeenCalledWith("pi:event", receive);
  expect(transport.invoke).toHaveBeenLastCalledWith("pi:unsubscribe", key);
  b();
  expect(transport.invoke).toHaveBeenLastCalledWith("pi:unsubscribe", key2);
});

it("reports rejected subscriptions and stops delivering errors after unsubscribe", async () => {
  transport.invoke.mockRejectedValueOnce(new Error("denied"));
  const listener = vi.fn();
  const stop = bridge.client.subscribe("foreign", listener);
  await Promise.resolve();
  expect(listener).toHaveBeenCalledWith(expect.objectContaining({ type: "error", threadId: "foreign", error: "Error: denied" }));
  stop();
  transport.invoke.mockRejectedValueOnce(new Error("denied"));
  const inactive = vi.fn();
  bridge.client.subscribe("foreign", inactive)();
  await Promise.resolve();
  expect(inactive).not.toHaveBeenCalled();
});

it("forwards only named credential operations", async () => {
  await bridge.listProviderAuth();
  await bridge.saveApiKey("fixture", "synthetic");
  await bridge.removeApiKey("fixture");
  expect(transport.invoke.mock.calls.slice(-3)).toEqual([
    ["pi:listProviderAuth"], ["pi:saveApiKey", "fixture", "synthetic"], ["pi:removeApiKey", "fixture"],
  ]);
});

it("subscribes to the native settings action without exposing IPC event data", () => {
  const listener = vi.fn();
  const unsubscribe = bridge.onManageApiKeys(listener);
  const [channel, receive] = transport.on.mock.calls.at(-1)!;
  expect(channel).toBe("pi:manageApiKeys");
  receive({ sender: "untrusted fixture" }, "unexpected payload");
  expect(listener).toHaveBeenCalledWith();
  unsubscribe();
  expect(transport.removeListener).toHaveBeenCalledWith("pi:manageApiKeys", receive);
});

it("given the experimental launch argument when loaded then only the four named MCP Apps methods are exposed", async () => {
  vi.resetModules();
  transport.expose.mockClear();
  const argv = process.argv;
  process.argv = [...argv, "--pi-desktop-experimental-mcp-apps"];
  try { await import("./index.cjs"); } finally { process.argv = argv; }
  const exposed = transport.expose.mock.calls.at(-1)![1] as { mcpApps: Record<string, (...args: unknown[]) => unknown> };
  expect(Object.keys(exposed.mcpApps).sort()).toEqual(["callTool", "describe", "loadResource", "release"]);
  await exposed.mcpApps.callTool!("t", "c", "pi-desktop-app://lease/", "bump", { n: 1 });
  expect(transport.invoke.mock.calls.at(-1)).toEqual(["pi:mcpApps:callTool", { threadId: "t", toolCallId: "c", url: "pi-desktop-app://lease/", name: "bump", arguments: { n: 1 } }]);
});

it("reports only the selected menu thread through named IPC", async () => {
  await bridge.setMenuThread("thread");
  await bridge.setMenuThread(null);
  expect(transport.invoke.mock.calls.slice(-2)).toEqual([["pi:setMenuThread", "thread"], ["pi:setMenuThread", null]]);
});

it("forwards only named extension action operations and hides IPC event data", async () => {
  const listener = vi.fn();
  const stop = bridge.onDesktopActions(listener);
  const [channel, receive] = transport.on.mock.calls.at(-1)!;
  const snapshot = { threadId: "thread", revision: 1, items: [], statuses: [{ id: "git", text: "main" }], widgets: [{ id: "project", title: "Project", lines: ["Ready"], location: "composer", actions: [{ label: "Run", command: "fixture", enabled: true }], collapsible: true }], prompts: [{ id: "review", label: "Review", text: "Review changes" }], apps: [{ id: "fixture", title: "Fixture", location: "header", version: 2 }] };
  expect(channel).toBe("pi:desktopActions");
  receive({ sender: "fixture" }, snapshot);
  expect(listener).toHaveBeenCalledWith(snapshot);
  stop();
  expect(transport.removeListener).toHaveBeenCalledWith("pi:desktopActions", receive);
  const request = { threadId: "thread", revision: 1, command: "fixture", location: "composer" as const, widgetId: "project" };
  await bridge.runExtensionAction(request);
  expect(transport.invoke).toHaveBeenLastCalledWith("pi:runExtensionAction", request);
});

it("forwards only named native app lease and handler operations", async () => {
  await bridge.openNativeApp("thread", 2);
  await bridge.callNativeAppTool("thread", "pi-desktop-app://token/", "refresh", "{}");
  await bridge.releaseNativeApp("thread", "pi-desktop-app://token/");
  expect(transport.invoke.mock.calls.slice(-3)).toEqual([
    ["pi:openNativeApp", { threadId: "thread", version: 2 }],
    ["pi:callNativeAppTool", { threadId: "thread", url: "pi-desktop-app://token/", name: "refresh", args: "{}" }],
    ["pi:releaseNativeApp", { threadId: "thread", url: "pi-desktop-app://token/" }],
  ]);
});
