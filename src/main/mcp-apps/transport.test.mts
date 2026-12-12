import { expect, it, vi } from "vitest";
import type { McpTransportFactory } from "@earendil-works/pi-coding-agent";
import { createAppsSession } from "./session.mjs";
import { toolMeta, wrapTransport } from "./transport.mjs";

type Transport = ReturnType<McpTransportFactory>;
const fake = () => {
  const sent: Record<string, unknown>[] = [];
  let deliver: (message: unknown) => void = () => {};
  const inner = {
    start: vi.fn(async () => {}), close: vi.fn(async () => {}),
    send: vi.fn(async (message: unknown) => { sent.push(message as Record<string, unknown>); }),
    onMessage: (listener: (message: unknown) => void) => { deliver = listener; return () => {}; },
    onError: () => () => {}, onClose: () => () => {},
  } as unknown as Transport;
  return { inner, sent, deliver: (message: unknown) => deliver(message) };
};

it("given metadata variants when parsed then visibility defaults to model and app and only ui:// uris are kept", () => {
  expect(toolMeta({ name: "a" })).toEqual({ visibility: ["model", "app"] });
  expect(toolMeta({ name: "a", _meta: { ui: { resourceUri: "ui://s/x", visibility: ["app", "bogus"] } } }))
    .toEqual({ resourceUri: "ui://s/x", visibility: ["app"] });
  expect(toolMeta({ name: "a", _meta: { "ui/resourceUri": "ui://s/legacy" } }).resourceUri).toBe("ui://s/legacy");
  expect(toolMeta({ name: "a", _meta: { ui: { resourceUri: "https://evil/x" } } }).resourceUri).toBeUndefined();
});

it("given an initialize request when sent then the apps capability is added and others are preserved", async () => {
  const { inner, sent } = fake();
  const wrapped = wrapTransport(inner, "demo", createAppsSession());
  await wrapped.send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { capabilities: { roots: {}, extensions: { other: {} } } } } as never);
  await wrapped.send({ jsonrpc: "2.0", id: 2, method: "tools/list" } as never);
  const caps = (sent[0]!.params as { capabilities: { roots: unknown; extensions: Record<string, unknown> } }).capabilities;
  expect(caps.roots).toEqual({});
  expect(caps.extensions).toEqual({ other: {}, "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] } });
  expect(sent[1]).toEqual({ jsonrpc: "2.0", id: 2, method: "tools/list" });
});

it("given tool list and call replies when observed then the session learns ui metadata and results while Pi still receives them", async () => {
  const { inner, deliver } = fake();
  const session = createAppsSession();
  const wrapped = wrapTransport(inner, "demo", session);
  const received: unknown[] = [];
  wrapped.onMessage(message => received.push(message));
  await wrapped.send({ jsonrpc: "2.0", id: 5, method: "tools/list" } as never);
  deliver({ jsonrpc: "2.0", id: 5, result: { tools: [{ name: "show", inputSchema: {}, _meta: { ui: { resourceUri: "ui://demo/a" } } }] } });
  await wrapped.send({ jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "show", arguments: { q: 1 } } } as never);
  deliver({ jsonrpc: "2.0", id: 6, result: { content: [], structuredContent: { s: 1 } } });
  session.onToolResult({ toolCallId: "t1", input: { q: 1 }, details: { server: "demo", tool: "show" } });
  expect(session.describe("t1")).toEqual({ resourceUri: "ui://demo/a" });
  expect(received).toHaveLength(2);
});

const withApp = async () => {
  const f = fake();
  const session = createAppsSession();
  const wrapped = wrapTransport(f.inner, "demo", session);
  const received: unknown[] = [];
  wrapped.onMessage(message => received.push(message));
  await wrapped.send({ jsonrpc: "2.0", id: 1, method: "tools/list" } as never);
  f.deliver({ jsonrpc: "2.0", id: 1, result: { tools: [
    { name: "show", inputSchema: {}, _meta: { ui: { resourceUri: "ui://demo/a" } } },
    { name: "bump", inputSchema: {}, _meta: { ui: { visibility: ["app"] } } },
  ] } });
  await wrapped.send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "show", arguments: {} } } as never);
  f.deliver({ jsonrpc: "2.0", id: 2, result: { content: [] } });
  session.onToolResult({ toolCallId: "t1", input: {}, details: { server: "demo", tool: "show" } });
  received.length = 0;
  return { ...f, session, wrapped, received };
};

it("given a host request when answered then its reply never reaches Pi", async () => {
  const { sent, deliver, session, received } = await withApp();
  const call = session.callTool("t1", "bump", { n: 1 });
  const request = sent.at(-1)!;
  expect(request).toMatchObject({ jsonrpc: "2.0", method: "tools/call", params: { name: "bump", arguments: { n: 1 } } });
  expect(String(request.id)).toMatch(/^pi-desktop-apps-/);
  deliver({ jsonrpc: "2.0", id: request.id, result: { content: [{ type: "text", text: "done" }] } });
  expect(await call).toEqual({ content: [{ type: "text", text: "done" }] });
  expect(received).toEqual([]);
});

it("given a failing or interrupted host request then it rejects explicitly", async () => {
  const { sent, deliver, session, wrapped } = await withApp();
  const failed = session.callTool("t1", "bump", {});
  deliver({ jsonrpc: "2.0", id: sent.at(-1)!.id, error: { code: -1, message: "server said no" } });
  await expect(failed).rejects.toThrow("server said no");
  const interrupted = session.callTool("t1", "bump", {});
  await wrapped.close();
  await expect(interrupted).rejects.toThrow("MCP connection closed");
  await expect(session.callTool("t1", "bump", {})).rejects.toThrow("connection is unavailable");
});
