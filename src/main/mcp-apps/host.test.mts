import { expect, it, vi } from "vitest";
import { createAppsHost, mcpAppsEnabled, mcpAppToolCallsEnabled } from "./host.mjs";
import { APP_MIME } from "./types.mjs";
import { createAppsSession } from "./session.mjs";

type Handler = (event: unknown, raw: unknown) => Promise<unknown>;
const setup = (allowed = "thread-1", appToolCalls = true) => {
  const handlers = new Map<string, Handler>();
  const host = createAppsHost({ appToolCalls });
  const assertSender = vi.fn((event: unknown) => { if ((event as { bad?: boolean }).bad) throw new Error("Untrusted IPC sender"); });
  const owned = vi.fn(async (id: unknown) => { if (id !== allowed) throw new Error("Thread not in selected workspace"); });
  host.register({ ipc: { handle: (name: string, fn: unknown) => handlers.set(name, fn as Handler) }, assertSender, owned } as never);
  const call = (name: string, raw: unknown, event: unknown = {}) => handlers.get("pi:mcpApps:" + name)!(event, raw);
  const request = vi.fn(async (method: string) => method === "resources/read"
    ? { contents: [{ uri: "ui://demo/a", mimeType: APP_MIME, text: "<p>app</p>" }] } : { content: [] });
  const session = createAppsSession();
  session.link("demo", {
    tools: new Map([["bump", { visibility: ["app"], explicitApp: true }], ["show", { resourceUri: "ui://demo/a", visibility: ["model", "app"], explicitApp: false }]]),
    hidden: () => false,
    request,
  });
  session.recordResult("demo", "show", {}, { content: [] });
  session.onToolResult({ toolCallId: "call-1", input: {}, details: { server: "demo", tool: "show" } });
  session.recordResult("demo", "show", {}, { content: [] });
  session.onToolResult({ toolCallId: "call-2", input: {}, details: { server: "demo", tool: "show" } });
  host.sessions.set("thread-1", session);
  const mount = async (toolCallId = "call-1", threadId = "thread-1") =>
    (await call("loadResource", { threadId, toolCallId, uri: "ui://demo/a" }) as { url: string }).url;
  return { host, call, assertSender, owned, mount, session, request };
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
  expect(await call("callTool", { threadId: "thread-1", toolCallId: "call-1", url: loaded.url, name: "bump" })).toEqual({ content: [] });
  await call("release", { threadId: "thread-1", url: loaded.url });
  expect(host.frames.serve(loaded.url).status).toBe(404);
});

it("given untrusted senders, foreign threads or malformed input when requested then each is rejected before any effect", async () => {
  const { host, call, owned, mount } = setup();
  const good = { threadId: "thread-1", toolCallId: "call-1" };
  await expect(call("describe", good, { bad: true })).rejects.toThrow("Untrusted IPC sender");
  expect(owned).not.toHaveBeenCalled();
  await expect(call("describe", { ...good, threadId: "thread-2" })).rejects.toThrow("Thread not in selected workspace");
  await expect(call("callTool", { ...good, threadId: "thread-2", url: "pi-desktop-app://x/", name: "bump" })).rejects.toThrow("Thread not in selected workspace");
  await expect(call("loadResource", { ...good, uri: "file:///etc/passwd" })).rejects.toThrow();
  await expect(call("loadResource", { ...good, uri: "ui://demo/a", serverId: "other" })).rejects.toThrow();
  await expect(call("callTool", { ...good, url: "pi-desktop-app://x/", name: "" })).rejects.toThrow();
  await expect(call("callTool", { ...good, url: "pi-desktop-app://x/", name: "show", arguments: "x" })).rejects.toThrow();
  await expect(call("callTool", { ...good, url: "pi-desktop-app://unknown/", name: "bump" })).rejects.toThrow("not available to apps");
  expect(host.frames.size()).toBe(0);
  await expect(call("callTool", { ...good, url: await mount(), name: "unknown" })).rejects.toThrow("not available to apps");
});

it("given a thread without app state when used then it fails explicitly, and drop or clear tears everything down", async () => {
  const { host, call } = setup("thread-2");
  await expect(call("callTool", { threadId: "thread-2", toolCallId: "call-1", url: "pi-desktop-app://x/", name: "bump" })).rejects.toThrow("No MCP app for this thread");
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

it("given a renderer reload when frames are cleared then live sessions keep links but the old lease can no longer call", async () => {
  const { host, call, mount } = setup();
  const url = await mount();
  host.clearFrames();
  expect(host.frames.serve(url).status).toBe(404);
  const bump = { threadId: "thread-1", toolCallId: "call-1", name: "bump" };
  await expect(call("callTool", { ...bump, url })).rejects.toThrow("not available to apps");
  expect(await call("callTool", { ...bump, url: await mount() })).toEqual({ content: [] });
});

it("given two apps in one thread when one lease is revoked or released then only its calls and pending results are refused", async () => {
  const { host, call, mount, session } = setup();
  const [one, two] = [await mount("call-1"), await mount("call-2")];
  const bump = (toolCallId: string, url: string) => ({ threadId: "thread-1", toolCallId, url, name: "bump" });
  expect(await call("callTool", bump("call-1", one))).toEqual({ content: [] });
  expect(await call("callTool", bump("call-2", two))).toEqual({ content: [] });
  // A frame cannot act under the other app's tool call id.
  await expect(call("callTool", bump("call-2", one))).rejects.toThrow("not available to apps");
  await expect(call("callTool", bump("call-1", two))).rejects.toThrow("not available to apps");
  // A pending call of app one is discarded when only its lease goes; app two is untouched.
  const real = session.callTool.bind(session);
  let finish!: () => void;
  session.callTool = async (...args) => { await new Promise<void>(resolve => { finish = resolve; }); return real(...args); };
  const pending = call("callTool", bump("call-1", one));
  await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
  host.frames.revoke(one);
  finish();
  await expect(pending).rejects.toThrow("not available to apps");
  session.callTool = real;
  await expect(call("callTool", bump("call-1", one))).rejects.toThrow("not available to apps");
  expect(await call("callTool", bump("call-2", two))).toEqual({ content: [] });
  await call("release", { threadId: "thread-1", url: two });
  await expect(call("callTool", bump("call-2", two))).rejects.toThrow("not available to apps");
});

it("given a call in flight when the session is replaced, the thread deleted, the renderer reloaded or the app shut down then its result is discarded", async () => {
  for (const event of ["replace", "delete", "reload", "shutdown"] as const) {
    const { host, call, mount, session } = setup();
    const url = await mount();
    const real = session.callTool.bind(session);
    let finish!: () => void;
    session.callTool = async (...args) => { await new Promise<void>(resolve => { finish = resolve; }); return real(...args); };
    const pending = call("callTool", { threadId: "thread-1", toolCallId: "call-1", url, name: "bump" });
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
    if (event === "replace") host.sessions.set("thread-1", createAppsSession());
    else if (event === "delete") host.drop("thread-1");
    else if (event === "reload") host.clearFrames();
    else host.shutdown();
    finish();
    await expect(pending).rejects.toThrow("not available to apps");
  }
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
  const host = createAppsHost({ appToolCalls: true });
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
  old.get("tool_result")!(event, ctx);
  expect(host.sessions.get("same")).toBe(live);
  fresh.get("session_shutdown")!({}, ctx);
  expect(host.sessions.has("same")).toBe(false);
  expect(host.frames.serve(url).status).toBe(404);
});

it("given an authorized thread when another thread's tool call id is used then it is rejected", async () => {
  const { host, call } = setup();
  host.sessions.set("thread-2", createAppsSession());
  const owned2 = setup("thread-2");
  const foreign = createAppsSession();
  owned2.host.sessions.set("thread-2", foreign);
  const url = owned2.host.frames.add("thread-2", "<p>x</p>", { toolCallId: "call-1", session: foreign });
  await expect(owned2.call("callTool", { threadId: "thread-2", toolCallId: "call-1", url, name: "bump" })).rejects.toThrow("Unknown MCP app tool call");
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
  await expect(call("callTool", { threadId: "thread-1", toolCallId: "call-1", url: "pi-desktop-app://x/", name: "bump" })).rejects.toThrow("No MCP app for this thread");
});

it("given oversized tool arguments from a guest when forwarded then the bridge rejects them before the server", async () => {
  const { call, mount } = setup();
  const url = await mount();
  await expect(call("callTool", { threadId: "thread-1", toolCallId: "call-1", url, name: "bump", arguments: { big: "x".repeat(100_001) } })).rejects.toThrow("Arguments too large");
  expect(await call("callTool", { threadId: "thread-1", toolCallId: "call-1", url, name: "bump", arguments: { ok: "x".repeat(1000) } })).toEqual({ content: [] });
});

it("given the Pi extension when registered then it hooks results, agent end and session shutdown", async () => {
  const host = createAppsHost({ appToolCalls: true });
  const { extension } = await host.session();
  const events: string[] = [];
  extension({ on: (name: string) => { events.push(name); } } as never);
  expect(events.sort()).toEqual(["agent_end", "session_shutdown", "tool_result"]);
});

it("given two threads with identical tool call ids and arguments when each loads and calls then neither sees the other's content or lease", async () => {
  const handlers = new Map<string, Handler>();
  const host = createAppsHost({ appToolCalls: true });
  host.register({ ipc: { handle: (name: string, fn: unknown) => handlers.set(name, fn as Handler) }, assertSender: () => undefined, owned: async () => undefined } as never);
  const call = (name: string, raw: unknown) => handlers.get("pi:mcpApps:" + name)!({}, raw);
  const requests: Record<string, string[]> = { "thread-1": [], "thread-2": [] };
  for (const id of ["thread-1", "thread-2"]) {
    const session = createAppsSession();
    session.link("demo", {
      tools: new Map([["bump", { visibility: ["app"], explicitApp: true }], ["show", { resourceUri: "ui://demo/a", visibility: ["model", "app"], explicitApp: false }]]),
      hidden: () => false,
      request: async (method: string) => {
        requests[id]!.push(method);
        return method === "resources/read" ? { contents: [{ uri: "ui://demo/a", mimeType: APP_MIME, text: "<p>" + id + "</p>" }] } : { content: [] };
      },
    });
    session.recordResult("demo", "show", {}, { content: [] });
    session.onToolResult({ toolCallId: "call-1", input: {}, details: { server: "demo", tool: "show" } });
    host.sessions.set(id, session);
  }
  const load = async (threadId: string) => (await call("loadResource", { threadId, toolCallId: "call-1", uri: "ui://demo/a" }) as { url: string }).url;
  const url1 = await load("thread-1");
  const url2 = await load("thread-2");
  expect(await host.frames.serve(url1).text()).toBe("<p>thread-1</p>");
  expect(await host.frames.serve(url2).text()).toBe("<p>thread-2</p>");
  const bump = { toolCallId: "call-1", name: "bump" };
  await expect(call("callTool", { ...bump, threadId: "thread-2", url: url1 })).rejects.toThrow("not available to apps");
  await expect(call("callTool", { ...bump, threadId: "thread-1", url: url2 })).rejects.toThrow("not available to apps");
  expect(requests["thread-2"]).toEqual(["resources/read"]);
  expect(requests["thread-1"]).toEqual(["resources/read"]);
  await call("callTool", { ...bump, threadId: "thread-1", url: url1 });
  expect(requests["thread-1"]).toEqual(["resources/read", "tools/call"]);
  expect(requests["thread-2"]).toEqual(["resources/read"]);
});

it("given the second opt-in when read from the environment then it needs both exact flags", () => {
  const both = { PI_DESKTOP_EXPERIMENTAL_MCP_APPS: "1", PI_DESKTOP_EXPERIMENTAL_MCP_APP_TOOL_CALLS: "1" };
  expect(mcpAppToolCallsEnabled(both)).toBe(true);
  expect(mcpAppToolCallsEnabled({ PI_DESKTOP_EXPERIMENTAL_MCP_APP_TOOL_CALLS: "1" })).toBe(false);
  for (const value of [undefined, "", "0", "true"]) expect(mcpAppToolCallsEnabled({ ...both, PI_DESKTOP_EXPERIMENTAL_MCP_APP_TOOL_CALLS: value })).toBe(false);
});

it("given app tool calls not opted in when an app renders and calls a visible tool then it is denied and no request is sent", async () => {
  const { call, request } = setup("thread-1", false);
  const loaded = await call("loadResource", { threadId: "thread-1", toolCallId: "call-1", uri: "ui://demo/a" }) as { url: string; input: unknown };
  expect(loaded.input).toEqual({});
  const reads = request.mock.calls.length;
  await expect(call("callTool", { threadId: "thread-1", toolCallId: "call-1", url: loaded.url, name: "bump", arguments: {} }))
    .rejects.toThrow(/^Tool not available to apps: app tool calls are disabled$/);
  expect(request.mock.calls.length).toBe(reads);
});
