import { afterEach, expect, it } from "vitest";
import { createMcpExtension, type ExtensionFactory, type McpTransportFactory } from "@earendil-works/pi-coding-agent";
import { createAppsSession, type AppsSession } from "./session.mjs";
import { hiddenIn, wrapTransport } from "./transport.mjs";

type Transport = ReturnType<McpTransportFactory>;
type Raw = Record<string, unknown>;
type Handler = (event: Raw, ctx: Raw) => unknown;
type Definition = { name: string; label: string; execute(id: string, params: Raw, signal: AbortSignal | undefined): Promise<{ details?: Raw; isError?: boolean }> };

const TOOLS = [
  { name: "show", inputSchema: { type: "object" }, _meta: { ui: { resourceUri: "ui://demo/a" } } },
  { name: "bump", inputSchema: { type: "object" }, _meta: { ui: { visibility: ["app"] } } },
  { name: "a.b", inputSchema: { type: "object" }, _meta: { ui: { visibility: ["app"] } } },
  { name: "a_b", inputSchema: { type: "object" } },
];

/** A real MCP server speaking JSON-RPC over an in-process transport; `gate` decides when each tools/call completes. */
function server(gate: (params: Raw, index: number) => Promise<Raw | "error">, stateless = false) {
  const wire: Raw[] = [];
  let deliver: (message: unknown) => void = () => {};
  let calls = 0;
  const reply = (id: unknown, result: Raw) => queueMicrotask(() => deliver({ jsonrpc: "2.0", id, result }));
  const transport = {
    start: async () => {},
    close: async () => {},
    onError: () => () => {},
    onClose: () => () => {},
    onMessage: (listener: (message: unknown) => void) => { deliver = listener; return () => {}; },
    async send(message: Raw) {
      wire.push(message);
      const params = (message.params ?? {}) as Raw;
      const meta = (params._meta ?? {}) as Raw;
      if (stateless && message.method !== "server/discover" && meta["io.modelcontextprotocol/protocolVersion"] === undefined) {
        queueMicrotask(() => deliver({ jsonrpc: "2.0", id: message.id, error: { code: -32602, message: "missing protocol version" } }));
      } else if (message.method === "server/discover") reply(message.id, { supportedVersions: ["2026-07-28"], capabilities: { tools: {} } });
      else if (message.method === "initialize") reply(message.id, { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "demo", version: "1" } });
      else if (message.method === "tools/list") reply(message.id, { tools: TOOLS });
      else if (message.method === "tools/call") {
        const index = ++calls;
        void gate(params, index).then(result => result === "error"
          ? deliver({ jsonrpc: "2.0", id: message.id, error: { code: -32000, message: "boom" } })
          : deliver({ jsonrpc: "2.0", id: message.id, result }));
      } else if (message.method === "resources/read") {
        reply(message.id, { contents: [{ uri: (params as { uri: string }).uri, mimeType: "text/html;profile=mcp-app", text: "<p>app</p>" }] });
      }
    },
  } as unknown as Transport;
  return { transport, wire };
}

const stubs: Array<() => Promise<void>> = [];
afterEach(async () => { await Promise.all(stubs.splice(0).map(stop => stop())); });

/** Drives the real Pi MCP extension (connection, naming, tool definitions) against the wrapped fake server. */
async function boot(gate: Parameters<typeof server>[0], session: AppsSession = createAppsSession(), stateless = false) {
  const fake = server(gate, stateless);
  const handlers = new Map<string, Handler>();
  const tools = new Map<string, Definition>();
  const pi = new Proxy({
    on: (name: string, handler: Handler) => { handlers.set(name, handler); return () => {}; },
    registerTool: (definition: Definition) => { tools.set(definition.name, definition); },
    getMcpServers: () => [], getActiveTools: () => [], getAllTools: () => [...tools.values()],
    getPendingNamespaces: () => [], setActiveTools: () => {},
  }, { get: (target, key) => (target as Raw)[key as string] ?? (() => {}) });
  const config = { command: "unused", exposure: "direct" as const, ...(stateless ? { protocol: "2026-07-28" as const } : {}) };
  const factory: McpTransportFactory = entry => wrapTransport(fake.transport, entry.name, session, hiddenIn(entry.config));
  const extension = createMcpExtension({
    loadConfig: () => ({ servers: [{ name: "demo", config, source: "test" }], errors: [] }),
    createTransport: factory, credentials: {} as never, logPath: "/tmp/opencode/sec358-mcp.log", startupWaitMs: 0,
  }) as ExtensionFactory;
  extension(pi as never);
  const ctx = { cwd: process.cwd(), modelRegistry: {}, hasUI: false, ui: { notify: () => {} }, signal: undefined };
  handlers.get("session_start")!({}, ctx);
  await (async () => { for (let i = 0; i < 200 && tools.size < TOOLS.length; i++) await new Promise(r => setTimeout(r, 10)); })();
  stubs.push(async () => { await handlers.get("session_shutdown")?.({}, ctx); });
  const byLabel = (label: string) => [...tools.values()].find(tool => tool.label === label)!;
  return { fake, tools, byLabel, session };
}

const tooled = (fake: ReturnType<typeof server>) => fake.wire.filter(m => m.method === "tools/call").map(m => (m.params as Raw).name);
const ok = (n: number): Raw => ({ content: [{ type: "text", text: "r" + n }], structuredContent: { n } });

it("given app-only tools when Pi's real tool definitions run them then the wire call is blocked, including collision-hashed names", async () => {
  const { fake, tools, byLabel } = await boot(async () => ok(1));
  const names = [byLabel("demo/bump"), byLabel("demo/a.b"), byLabel("demo/a_b")].map(tool => tool.name);
  expect(new Set(names).size).toBe(3);
  expect(byLabel("demo/a.b").name).toMatch(/[0-9a-f]{4,}$/);
  expect(tools.size).toBeGreaterThanOrEqual(4);

  const blocked = await Promise.allSettled([byLabel("demo/bump"), byLabel("demo/a.b")].map(tool => tool.execute("id-" + tool.label, {}, undefined)));

  expect(blocked.map(item => item.status === "rejected" ? String(item.reason) : "resolved").every(text => text.includes("only available to its app"))).toBe(true);
  expect(tooled(fake)).toEqual([]);
  const allowed = await byLabel("demo/a_b").execute("id-ab", {}, undefined);
  expect(allowed.isError).not.toBe(true);
  expect(tooled(fake)).toEqual(["a_b"]);
});

it("given identical concurrent calls completing out of order when bound then neither gets an app, and key order never changes a single call's binding", async () => {
  const releases: Array<(result: Raw) => void> = [];
  const { byLabel, session } = await boot(params => (params.arguments as Raw).solo ? Promise.resolve(ok(9)) : new Promise<Raw>(resolve => { releases.push(resolve); }));
  const show = byLabel("demo/show");
  const first = show.execute("t1", { q: { a: 1, b: 2 } }, undefined), second = show.execute("t2", { q: { a: 1, b: 2 } }, undefined);
  await new Promise(r => setTimeout(r, 50));
  releases[1]!(ok(2)); releases[0]!(ok(1));
  await Promise.all([first, second]);

  session.onToolResult({ toolCallId: "t2", input: { q: { b: 2, a: 1 } }, details: { server: "demo", tool: "show" } });
  session.onToolResult({ toolCallId: "t1", input: { q: { a: 1, b: 2 } }, details: { server: "demo", tool: "show" } });

  expect(session.describe("t1")).toBeUndefined();
  expect(session.describe("t2")).toBeUndefined();
  await show.execute("t3", { solo: true, k: { y: 2, x: 1 } }, undefined);
  session.onToolResult({ toolCallId: "t3", input: { k: { x: 1, y: 2 }, solo: true }, details: { server: "demo", tool: "show" } });
  const loaded = await session.readApp("t3", "ui://demo/a");
  expect(loaded.result).toEqual({ content: [{ type: "text", text: "r9" }], structuredContent: { n: 9 } });
});

it("given one failing call among identical sequential calls when each result is bound then every app shows its own result", async () => {
  let n = 0;
  const { byLabel, session } = await boot(async () => (++n === 1 ? "error" : ok(n)));
  const show = byLabel("demo/show");
  await expect(show.execute("e1", { q: 1 }, undefined)).rejects.toThrow();
  await show.execute("e2", { q: 1 }, undefined);
  session.onToolResult({ toolCallId: "e2", input: { q: 1 }, details: { server: "demo", tool: "show" } });
  await show.execute("e3", { q: 1 }, undefined);
  session.onToolResult({ toolCallId: "e3", input: { q: 1 }, details: { server: "demo", tool: "show" } });

  expect((await session.readApp("e2", "ui://demo/a")).result.structuredContent).toEqual({ n: 2 });
  expect((await session.readApp("e3", "ui://demo/a")).result.structuredContent).toEqual({ n: 3 });
});

it("given two Pi sessions with the same server name when a tool call id is used across them then the other session never resolves it", async () => {
  const one = await boot(async () => ok(1)), two = await boot(async () => ok(2));
  await one.byLabel("demo/show").execute("same-id", { q: 1 }, undefined);
  one.session.onToolResult({ toolCallId: "same-id", input: { q: 1 }, details: { server: "demo", tool: "show" } });
  two.session.onToolResult({ toolCallId: "same-id", input: { q: 1 }, details: { server: "demo", tool: "show" } });

  expect(one.session.describe("same-id")).toEqual({ resourceUri: "ui://demo/a" });
  expect(two.session.describe("same-id")).toBeUndefined();
  await expect(two.session.readApp("same-id", "ui://demo/a")).rejects.toThrow("Unknown MCP app tool call");
});

it("given the stateless 2026-07-28 protocol when connected through the wrapper then no capability is advertised, app-only tools stay blocked and host requests fail closed", async () => {
  const { fake, byLabel, session } = await boot(async () => ok(1), createAppsSession(), true);
  expect(fake.wire.some(m => m.method === "initialize")).toBe(false);
  expect(JSON.stringify(fake.wire)).not.toContain("io.modelcontextprotocol/ui");

  await expect(byLabel("demo/bump").execute("s1", {}, undefined)).rejects.toThrow("only available to its app");
  await byLabel("demo/show").execute("s2", { q: 1 }, undefined);
  session.onToolResult({ toolCallId: "s2", input: { q: 1 }, details: { server: "demo", tool: "show" } });

  expect(tooled(fake)).toEqual(["show"]);
  await expect(session.readApp("s2", "ui://demo/a")).rejects.toThrow("Request failed");
  await expect(session.callTool("s2", "bump", {})).rejects.toThrow("Request failed");
  const own = fake.wire.filter(m => String(m.id).startsWith("pi-desktop-apps-"));
  expect(own.map(m => m.method)).toEqual(["resources/read", "tools/call"]);
  expect(own.every(m => (m.params as Raw)._meta === undefined)).toBe(true);
});
