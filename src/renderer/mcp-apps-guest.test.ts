import { expect, it, vi } from "vitest";
import { createGuestHost } from "./mcp-apps-guest";

const setup = (callTool = vi.fn(async () => ({ content: [{ type: "text", text: "ok" }] }))) => {
  const posted: unknown[] = [];
  const resize = vi.fn();
  const handle = createGuestHost({
    info: { url: "pi-mcp-app://x/", input: { q: 1 }, result: { content: [], structuredContent: { s: 2 } } },
    theme: "dark", post: message => posted.push(message), callTool, resize,
  });
  return { posted, resize, handle, callTool };
};

it("given ui/initialize when handled then the host answers with its context", async () => {
  const { posted, handle } = setup();
  await handle({ jsonrpc: "2.0", id: 7, method: "ui/initialize", params: {} });
  expect(posted).toEqual([expect.objectContaining({ jsonrpc: "2.0", id: 7, result: expect.objectContaining({
    protocolVersion: "2026-01-26", hostContext: expect.objectContaining({ theme: "dark", displayMode: "inline" }) }) })]);
});

it("given initialized twice when handled then tool input and result are delivered exactly once", async () => {
  const { posted, handle } = setup();
  await handle({ jsonrpc: "2.0", method: "ui/notifications/initialized" });
  await handle({ jsonrpc: "2.0", method: "ui/notifications/initialized" });
  expect(posted).toEqual([
    { jsonrpc: "2.0", method: "ui/notifications/tool-input", params: { arguments: { q: 1 } } },
    { jsonrpc: "2.0", method: "ui/notifications/tool-result", params: { content: [], structuredContent: { s: 2 } } },
  ]);
});

it("given tools/call when handled then results and failures are mapped to JSON-RPC and bad names are refused", async () => {
  const failing = vi.fn(async () => { throw new Error("Error invoking remote method 'pi:mcpApps:callTool': Error: /secret/path leaked by server"); });
  const ok = setup();
  await ok.handle({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "bump", arguments: { n: 1 } } });
  expect(ok.callTool).toHaveBeenCalledWith("bump", { n: 1 });
  expect(ok.posted).toEqual([{ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: "ok" }] } }]);
  const denied = setup(vi.fn(async () => { throw new Error("Error invoking remote method 'x': Error: Tool is not available to apps of this server"); }));
  await denied.handle({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "y" } });
  expect(denied.posted).toEqual([{ jsonrpc: "2.0", id: 4, error: { code: -32001, message: "Tool not available" } }]);
  const bad = setup(failing);
  await bad.handle({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "x" } });
  await bad.handle({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: 5 } });
  expect(bad.posted).toEqual([
    { jsonrpc: "2.0", id: 2, error: { code: -32000, message: "Request failed" } },
    { jsonrpc: "2.0", id: 3, error: { code: -32602, message: "Invalid tool name" } },
  ]);
});

it("given sizing, unknown methods and junk when handled then height is clamped and everything else is refused or ignored", async () => {
  const { posted, resize, handle } = setup();
  await handle({ jsonrpc: "2.0", method: "ui/notifications/size-changed", params: { height: 5000 } });
  await handle({ jsonrpc: "2.0", method: "ui/notifications/size-changed", params: { height: 1 } });
  await handle({ jsonrpc: "2.0", method: "ui/notifications/size-changed", params: { height: "tall" } });
  expect(resize.mock.calls).toEqual([[800], [40]]);
  await handle({ jsonrpc: "2.0", id: 9, method: "resources/read", params: { uri: "ui://x" } });
  await handle({ jsonrpc: "2.0", id: 10, method: "ping" });
  await handle("junk"); await handle(null); await handle({ id: 1, method: "ping" });
  expect(posted).toEqual([
    { jsonrpc: "2.0", id: 9, error: { code: -32601, message: "Method not found" } },
    { jsonrpc: "2.0", id: 10, result: {} },
  ]);
});
