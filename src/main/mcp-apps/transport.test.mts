import { expect, it, vi } from "vitest";
import type { McpTransportFactory } from "@earendil-works/pi-coding-agent";
import { createAppsSession } from "./session.mjs";
import { hiddenIn, toolMeta, wrapTransport } from "./transport.mjs";

type Transport = ReturnType<McpTransportFactory>;
const fake = () => {
  const sent: Record<string, unknown>[] = [];
  let deliver: (message: unknown) => void = () => {};
  let closed: () => void = () => {};
  const inner = {
    start: vi.fn(async () => {}), close: vi.fn(async () => {}),
    send: vi.fn(async (message: unknown) => { sent.push(message as Record<string, unknown>); }),
    onMessage: (listener: (message: unknown) => void) => { deliver = listener; return () => {}; },
    onError: () => () => {}, onClose: (listener: () => void) => { closed = listener; return () => {}; },
  } as unknown as Transport;
  return { inner, sent, deliver: (message: unknown) => deliver(message), close: () => closed() };
};

it("given metadata variants when parsed then visibility defaults to model and app and only ui:// uris are kept", () => {
  expect(toolMeta({ name: "a" })).toEqual({ visibility: ["model", "app"], explicitApp: false });
  expect(toolMeta({ name: "a", _meta: { ui: { resourceUri: "ui://s/x", visibility: ["app", "bogus"] } } }))
    .toEqual({ resourceUri: "ui://s/x", visibility: ["app"], explicitApp: true });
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
  wrapped.onClose(() => {});
  await wrapped.send({ jsonrpc: "2.0", id: 1, method: "tools/list" } as never);
  f.deliver({ jsonrpc: "2.0", id: 1, result: { tools: [
    { name: "show", inputSchema: {}, _meta: { ui: { resourceUri: "ui://demo/a" } } },
    { name: "bump", inputSchema: {}, _meta: { ui: { visibility: ["app"] } } },
  ] } });
  await wrapped.send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "show", arguments: {} } } as never);
  f.deliver({ jsonrpc: "2.0", id: 2, result: { content: [] } });
  session.onToolResult({ toolCallId: "t1", input: {}, details: { server: "demo", tool: "show" } });
  received.length = 0;
  return { ...f, session, wrapped, received, closeInner: () => f.close() };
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

it("given a failing or interrupted host request then it rejects with a generic error", async () => {
  const { sent, deliver, session, wrapped } = await withApp();
  const failed = session.callTool("t1", "bump", {});
  deliver({ jsonrpc: "2.0", id: sent.at(-1)!.id, error: { code: -1, message: "server said no" } });
  await expect(failed).rejects.toThrow("Request failed");
  const interrupted = session.callTool("t1", "bump", {});
  await wrapped.close();
  await expect(interrupted).rejects.toThrow("Request failed");
  await expect(session.callTool("t1", "bump", {})).rejects.toThrow("connection is unavailable");
});

it("given a Pi-originated call to an app-only tool when sent then it never reaches the server and Pi gets an error reply", async () => {
  const { sent, wrapped, deliver } = await withApp();
  const replies: unknown[] = [];
  wrapped.onMessage(message => replies.push(message));
  const before = sent.length;
  await wrapped.send({ jsonrpc: "2.0", id: 40, method: "tools/call", params: { name: "bump", arguments: {} } } as never);
  await Promise.resolve();
  expect(sent.length).toBe(before);
  expect(replies).toEqual([{ jsonrpc: "2.0", id: 40, error: { code: -32602, message: "This MCP tool is only available to its app." } }]);
  await wrapped.send({ jsonrpc: "2.0", id: 41, method: "tools/call", params: { name: "show", arguments: {} } } as never);
  expect(sent.at(-1)).toMatchObject({ id: 41, method: "tools/call" });
  void deliver;
});

it("given too many concurrent host requests when issued then the excess is rejected and a closed connection rejects all pending ones", async () => {
  const { session, close } = await withApp();
  const calls = Array.from({ length: 8 }, () => session.callTool("t1", "bump", {}));
  await expect(session.callTool("t1", "bump", {})).rejects.toThrow("Request failed");
  vi.spyOn(console, "warn").mockImplementation(() => {});
  close();
  await expect(Promise.allSettled(calls)).resolves.toSatisfy((results: PromiseSettledResult<unknown>[]) => results.every(r => r.status === "rejected"));
});

it("given a reconnect when a new transport is created then the new link serves apps and the old one cannot clear it", async () => {
  const first = await withApp();
  const second = fake();
  const next = wrapTransport(second.inner, "demo", first.session);
  next.onMessage(() => {});
  await next.send({ jsonrpc: "2.0", id: 1, method: "tools/list" } as never);
  second.deliver({ jsonrpc: "2.0", id: 1, result: { tools: [{ name: "bump", inputSchema: {}, _meta: { ui: { visibility: ["app"] } } }] } });
  const call = first.session.callTool("t1", "bump", {});
  expect(second.sent.at(-1)).toMatchObject({ method: "tools/call" });
  expect(first.sent.filter(m => m.method === "tools/call").length).toBe(1);
  second.deliver({ jsonrpc: "2.0", id: second.sent.at(-1)!.id, result: { content: [] } });
  await expect(call).resolves.toEqual({ content: [] });
  await first.wrapped.close();
  const again = first.session.callTool("t1", "bump", {});
  expect(second.sent.at(-1)).toMatchObject({ method: "tools/call" });
  second.deliver({ jsonrpc: "2.0", id: second.sent.at(-1)!.id, result: { content: [] } });
  await expect(again).resolves.toEqual({ content: [] });
});

it("given Pi exposure config when evaluated then hidden tools, patterns and disabled servers are detected", () => {
  const hidden = hiddenIn({ exposure: "direct", toolExposure: { secret: "hidden", "admin_*": "hidden", ok: "direct" } });
  expect([hidden("secret"), hidden("admin_x"), hidden("ok"), hidden("other")]).toEqual([true, true, false, false]);
  expect(hiddenIn({ exposure: "hidden" })("anything")).toBe(true);
  expect(hiddenIn({ enabled: false })("anything")).toBe(true);
  expect(hiddenIn({})("anything")).toBe(false);
});

it("given requests that are never answered when many are sent then observation state stays bounded", async () => {
  const { sent, deliver, wrapped, session } = await withApp();
  for (let i = 0; i < 300; i++) await wrapped.send({ jsonrpc: "2.0", id: 1000 + i, method: "tools/call", params: { name: "show", arguments: { i } } } as never);
  expect(sent.length).toBeGreaterThan(300);
  deliver({ jsonrpc: "2.0", id: 1000, result: { content: [], structuredContent: { evicted: true } } });
  deliver({ jsonrpc: "2.0", id: 1299, result: { content: [], structuredContent: { kept: true } } });
  session.onToolResult({ toolCallId: "old", input: { i: 0 }, details: { server: "demo", tool: "show" } });
  session.onToolResult({ toolCallId: "new", input: { i: 299 }, details: { server: "demo", tool: "show" } });
  expect([session.describe("old"), session.describe("new")]).toEqual([undefined, { resourceUri: "ui://demo/a" }]);
});

it("given a refresh whose second tools/list page fails when a model call to a page-2 app-only tool is sent then it is still blocked", async () => {
  const { sent, deliver, wrapped } = await withApp();
  const replies: unknown[] = [];
  wrapped.onMessage(message => replies.push(message));
  await wrapped.send({ jsonrpc: "2.0", id: 50, method: "tools/list" } as never);
  deliver({ jsonrpc: "2.0", id: 50, result: { tools: [{ name: "show", inputSchema: {} }], nextCursor: "p2" } });
  await wrapped.send({ jsonrpc: "2.0", id: 51, method: "tools/list", params: { cursor: "p2" } } as never);
  deliver({ jsonrpc: "2.0", id: 51, error: { code: -32000, message: "boom" } });
  const before = sent.length;
  await wrapped.send({ jsonrpc: "2.0", id: 52, method: "tools/call", params: { name: "bump", arguments: {} } } as never);
  await Promise.resolve();
  expect(sent.length).toBe(before);
  expect(replies.at(-1)).toMatchObject({ id: 52, error: { message: "This MCP tool is only available to its app." } });
});

it("given a complete paginated refresh when the last page arrives then the new map replaces the old one", async () => {
  const { sent, deliver, wrapped, session } = await withApp();
  await wrapped.send({ jsonrpc: "2.0", id: 60, method: "tools/list" } as never);
  deliver({ jsonrpc: "2.0", id: 60, result: { tools: [{ name: "a", inputSchema: {} }], nextCursor: "n" } });
  await wrapped.send({ jsonrpc: "2.0", id: 61, method: "tools/list", params: { cursor: "n" } } as never);
  deliver({ jsonrpc: "2.0", id: 61, result: { tools: [{ name: "b", inputSchema: {}, _meta: { ui: { visibility: ["app"] } } }] } });
  await expect(session.callTool("t1", "bump", {})).rejects.toThrow("not available to apps");
  const call = session.callTool("t1", "b", {});
  deliver({ jsonrpc: "2.0", id: sent.at(-1)!.id, result: { content: [] } });
  await expect(call).resolves.toEqual({ content: [] });
});

it("given a JSON-RPC batch from Pi when sent then it is rejected and nothing is forwarded", async () => {
  const { sent, wrapped } = await withApp();
  const before = sent.length;
  await expect(wrapped.send([{ jsonrpc: "2.0", id: 70, method: "tools/call", params: { name: "bump" } }] as never)).rejects.toThrow("batches");
  expect(sent.length).toBe(before);
});

it("given Pi's own exposure resolution when compared then hiddenIn agrees across servers, overrides, patterns and disabled servers", async () => {
  const url = new URL("./core/mcp-servers.js", import.meta.resolve("@earendil-works/pi-coding-agent"));
  const pi = await import(url.href) as { getMcpToolExposure(config: object, tool: string): string };
  const configs = [
    {}, { exposure: "hidden" }, { exposure: "direct" },
    { exposure: "hidden", toolExposure: { ok: "direct", "ok_*": "deferred" } },
    { exposure: "direct", toolExposure: { secret: "hidden", "admin_*": "hidden", "*_x": "direct" } },
    { toolExposure: { "a.b": "hidden", "*": "hidden" } },
  ];
  for (const config of configs) {
    for (const tool of ["ok", "ok_1", "secret", "admin_x", "other", "a.b", "axb"]) {
      expect(hiddenIn(config)(tool), JSON.stringify([config, tool])).toBe(pi.getMcpToolExposure(config, tool) === "hidden");
    }
  }
});
