import { expect, it, vi } from "vitest";
import { createAppsHost, mcpAppsEnabled } from "./host.mjs";
import { APP_MIME } from "./types.mjs";
import { createAppsSession } from "./session.mjs";

type Handler = (event: unknown, raw: unknown) => Promise<unknown>;
const setup = (allowed = "thread-1") => {
  const handlers = new Map<string, Handler>();
  const host = createAppsHost();
  const assertSender = vi.fn((event: unknown) => { if ((event as { bad?: boolean }).bad) throw new Error("Untrusted IPC sender"); });
  const owned = vi.fn(async (id: unknown) => { if (id !== allowed) throw new Error("Thread not in selected workspace"); });
  host.register({ ipc: { handle: (name: string, fn: unknown) => handlers.set(name, fn as Handler) }, assertSender, owned } as never);
  const call = (name: string, raw: unknown, event: unknown = {}) => handlers.get("pi:mcpApps:" + name)!(event, raw);
  const session = createAppsSession();
  session.link("demo", {
    tools: new Map([["bump", { visibility: ["app"], explicitApp: true }], ["show", { resourceUri: "ui://demo/a", visibility: ["model", "app"], explicitApp: false }]]),
    hidden: () => false,
    request: vi.fn(async (method: string) => method === "resources/read"
      ? { contents: [{ uri: "ui://demo/a", mimeType: APP_MIME, text: "<p>app</p>" }] } : { content: [] }),
  });
  session.recordResult("demo", "show", {}, { content: [] });
  session.onToolResult({ toolCallId: "call-1", input: {}, details: { server: "demo", tool: "show" } });
  host.sessions.set("thread-1", session);
  return { host, call, assertSender, owned };
};

it("given the flag when read from the environment then only the exact value 1 enables the host", () => {
  expect(mcpAppsEnabled({ PI_DESKTOP_EXPERIMENTAL_MCP_APPS: "1" })).toBe(true);
  for (const value of [undefined, "", "0", "true", "yes"]) expect(mcpAppsEnabled({ PI_DESKTOP_EXPERIMENTAL_MCP_APPS: value })).toBe(false);
});

it("given an authorized thread when an app is loaded then a frame url is issued and calls reach the server", async () => {
  const { host, call } = setup();
  expect(await call("describe", { threadId: "thread-1", toolCallId: "call-1" })).toEqual({ resourceUri: "ui://demo/a" });
  const loaded = await call("loadResource", { threadId: "thread-1", toolCallId: "call-1", uri: "ui://demo/a" }) as { url: string };
  expect(await host.frames.serve(loaded.url).text()).toBe("<p>app</p>");
  expect(await call("callTool", { threadId: "thread-1", toolCallId: "call-1", name: "bump" })).toEqual({ content: [] });
  await call("release", { threadId: "thread-1", url: loaded.url });
  expect(host.frames.serve(loaded.url).status).toBe(404);
});

it("given untrusted senders, foreign threads or malformed input when requested then each is rejected before any effect", async () => {
  const { host, call, owned } = setup();
  const good = { threadId: "thread-1", toolCallId: "call-1" };
  await expect(call("describe", good, { bad: true })).rejects.toThrow("Untrusted IPC sender");
  expect(owned).not.toHaveBeenCalled();
  await expect(call("describe", { ...good, threadId: "thread-2" })).rejects.toThrow("Thread not in selected workspace");
  await expect(call("callTool", { ...good, threadId: "thread-2", name: "bump" })).rejects.toThrow("Thread not in selected workspace");
  await expect(call("loadResource", { ...good, uri: "file:///etc/passwd" })).rejects.toThrow();
  await expect(call("loadResource", { ...good, uri: "ui://demo/a", serverId: "other" })).rejects.toThrow();
  await expect(call("callTool", { ...good, name: "" })).rejects.toThrow();
  await expect(call("callTool", { ...good, name: "show" , arguments: "x" })).rejects.toThrow();
  await expect(call("callTool", { ...good, name: "unknown" })).rejects.toThrow("not available to apps");
  expect(host.frames.size()).toBe(0);
});

it("given a thread without app state when used then it fails explicitly, and drop or clear tears everything down", async () => {
  const { host, call } = setup("thread-2");
  await expect(call("callTool", { threadId: "thread-2", toolCallId: "call-1", name: "bump" })).rejects.toThrow("No MCP app for this thread");
  expect(await call("describe", { threadId: "thread-2", toolCallId: "call-1" })).toBeUndefined();
  const { host: other, call: callOther } = setup();
  const { url } = await callOther("loadResource", { threadId: "thread-1", toolCallId: "call-1", uri: "ui://demo/a" }) as { url: string };
  other.drop("thread-1");
  expect(other.frames.serve(url).status).toBe(404);
  expect(other.sessions.size).toBe(0);
  const again = setup();
  await again.call("loadResource", { threadId: "thread-1", toolCallId: "call-1", uri: "ui://demo/a" });
  again.host.shutdown();
  expect(again.host.frames.size()).toBe(0);
  expect(again.host.sessions.size).toBe(0);
  expect(host.sessions.size).toBe(1);
});

it("given a renderer reload when frames are cleared then live sessions keep links, visibility rules and app tool calls", async () => {
  const { host, call } = setup();
  const { url } = await call("loadResource", { threadId: "thread-1", toolCallId: "call-1", uri: "ui://demo/a" }) as { url: string };
  host.clearFrames();
  expect(host.frames.serve(url).status).toBe(404);
  const bump = { threadId: "thread-1", toolCallId: "call-1", name: "bump" };
  await expect(call("callTool", bump)).rejects.toThrow("not available to apps");
  await call("loadResource", { threadId: "thread-1", toolCallId: "call-1", uri: "ui://demo/a" });
  expect(await call("callTool", bump)).toEqual({ content: [] });
});

it("given a revoked or released lease when the app calls a tool then the call is refused", async () => {
  const { host, call } = setup();
  const bump = { threadId: "thread-1", toolCallId: "call-1", name: "bump" };
  const { url } = await call("loadResource", { threadId: "thread-1", toolCallId: "call-1", uri: "ui://demo/a" }) as { url: string };
  expect(await call("callTool", bump)).toEqual({ content: [] });
  host.frames.revoke(url);
  await expect(call("callTool", bump)).rejects.toThrow("not available to apps");
});

it("given a load in flight on one thread when another thread is dropped then the unrelated load still completes", async () => {
  const { host, call } = setup();
  const session = host.sessions.get("thread-1")!;
  const real = session.readApp.bind(session);
  let release!: () => void;
  session.readApp = async (...args) => { await new Promise<void>(resolve => { release = resolve; }); return real(...args); };
  const loading = call("loadResource", { threadId: "thread-1", toolCallId: "call-1", uri: "ui://demo/a" });
  await vi.waitFor(() => expect(release).toBeTypeOf("function"));
  host.sessions.set("thread-9", createAppsSession());
  host.frames.add("thread-9", "<p>x</p>");
  host.drop("thread-9");
  release();
  const { url } = await loading as { url: string };
  expect(host.frames.serve(url).status).toBe(200);
});

it("given a late shutdown of a replaced same-id session when it fires then the live successor keeps its state", async () => {
  const host = createAppsHost();
  const hooks = async () => {
    const handlers = new Map<string, (event: unknown, ctx: unknown) => void>();
    const { extension } = await host.session();
    extension({ on: (name: string, fn: (event: unknown, ctx: unknown) => void) => handlers.set(name, fn) } as never);
    return handlers;
  };
  const ctx = { sessionManager: { getSessionId: () => "same" } };
  const event = { toolCallId: "x", input: {}, details: {} };
  const old = await hooks(), fresh = await hooks();
  old.get("tool_result")!(event, ctx);
  const first = host.sessions.get("same");
  fresh.get("tool_result")!(event, ctx);
  const live = host.sessions.get("same");
  expect(live).not.toBe(first);
  const url = host.frames.add("same", "<p>live</p>");
  old.get("session_shutdown")!({}, ctx);
  expect(host.sessions.get("same")).toBe(live);
  expect(host.frames.serve(url).status).toBe(200);
  fresh.get("session_shutdown")!({}, ctx);
  expect(host.sessions.has("same")).toBe(false);
  expect(host.frames.serve(url).status).toBe(404);
});

it("given an authorized thread when another thread's tool call id is used then it is rejected", async () => {
  const { host, call } = setup();
  host.sessions.set("thread-2", createAppsSession());
  const owned2 = setup("thread-2");
  owned2.host.sessions.set("thread-2", createAppsSession());
  owned2.host.frames.add("thread-2", "<p>x</p>");
  await expect(owned2.call("callTool", { threadId: "thread-2", toolCallId: "call-1", name: "bump" })).rejects.toThrow("Unknown MCP app tool call");
  await expect(call("loadResource", { threadId: "thread-2", toolCallId: "call-1", uri: "ui://demo/a" })).rejects.toThrow("Thread not in selected workspace");
});

it("given a load in flight when the renderer reloads or the thread is dropped then no orphan frame is created", async () => {
  for (const stale of ["clearFrames", "drop"] as const) {
    const { host, call } = setup();
    const session = host.sessions.get("thread-1")!;
    const real = session.readApp.bind(session);
    let release!: () => void;
    session.readApp = async (...args) => { await new Promise<void>(resolve => { release = resolve; }); return real(...args); };
    const loading = call("loadResource", { threadId: "thread-1", toolCallId: "call-1", uri: "ui://demo/a" });
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    if (stale === "drop") host.drop("thread-1"); else host.clearFrames();
    release();
    await expect(loading).rejects.toThrow();
    expect(host.frames.size()).toBe(0);
  }
});

it("given a released or dropped thread when its old tool call id is used then reads and tool calls are refused", async () => {
  const { host, call } = setup();
  host.drop("thread-1");
  await expect(call("loadResource", { threadId: "thread-1", toolCallId: "call-1", uri: "ui://demo/a" })).rejects.toThrow("No MCP app for this thread");
  await expect(call("callTool", { threadId: "thread-1", toolCallId: "call-1", name: "bump" })).rejects.toThrow("No MCP app for this thread");
});

it("given oversized tool arguments from a guest when forwarded then the bridge rejects them before the server", async () => {
  const { host, call } = setup();
  host.frames.add("thread-1", "<p>x</p>");
  await expect(call("callTool", { threadId: "thread-1", toolCallId: "call-1", name: "bump", arguments: { big: "x".repeat(100_001) } })).rejects.toThrow("Arguments too large");
  expect(await call("callTool", { threadId: "thread-1", toolCallId: "call-1", name: "bump", arguments: { ok: "x".repeat(1000) } })).toEqual({ content: [] });
});

it("given the Pi extension when registered then it hooks results, agent end and session shutdown", async () => {
  const host = createAppsHost();
  const { extension } = await host.session();
  const events: string[] = [];
  extension({ on: (name: string) => { events.push(name); } } as never);
  expect(events.sort()).toEqual(["agent_end", "session_shutdown", "tool_result"]);
});
