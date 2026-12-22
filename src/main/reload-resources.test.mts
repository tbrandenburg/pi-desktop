import { setImmediate as flush } from "node:timers/promises";
import { expect, it, vi } from "vitest";
import type { ExtensionFactory, ExtensionToolContext, ToolDefinition } from "@earendil-works/pi-coding-agent";
import { createReloadResourcesExtension } from "./reload-resources.mjs";

type Api = Parameters<ExtensionFactory>[0];
function fixture(id = "origin") {
  const events = new Map<string, (...args: unknown[]) => void>();
  const notify = vi.fn();
  const abort = new AbortController();
  const request = vi.fn(async (_id: string, _current: () => boolean, _resume: boolean) => {});
  let tool!: ToolDefinition;
  let command!: Parameters<Api["registerCommand"]>[1];
  const state = { idle: false, pending: false };
  const ctx = { sessionManager: { getSessionId: () => id }, isIdle: () => state.idle, hasPendingMessages: () => state.pending };
  void createReloadResourcesExtension(request, abort.signal)({
    on: (name: string, cb: (...args: unknown[]) => void) => events.set(name, cb),
    events: { emit: notify },
    registerTool: (definition: ToolDefinition) => { tool = definition; },
    registerCommand: (_name: string, definition: typeof command) => { command = definition; },
  } as unknown as Api);
  const emit = (name: string, event?: unknown) => events.get(name)!(event, ctx);
  const start = (messageType = "user") => emit("before_agent_start", { messageType });
  const settle = (aborted = false) => { state.idle = true; emit("agent_settled", { aborted }); };
  const run = (input: unknown = {}, signal?: AbortSignal) => tool.execute("call", input, signal, undefined, ctx as unknown as ExtensionToolContext);
  return { request, start, settle, run, emit, state, abort, notify, tool,
    command: () => command.handler("", ctx as unknown as Parameters<typeof command.handler>[1]) };
}

it("accepts one exact reload request per user run, defers to settlement, and keeps session identity", async () => {
  const a = fixture("requesting-thread"), b = fixture("other-thread");
  expect(a.tool.name).toBe("reload_resources");
  await expect(a.run()).rejects.toThrow("new user prompt");
  a.start("custom");
  await expect(a.run()).rejects.toThrow("new user prompt");
  a.start();
  await expect(a.run({ threadId: "other-thread" })).rejects.toThrow();
  await expect(a.run({}, AbortSignal.abort())).rejects.toThrow();
  expect((await a.run()).content).toEqual([{ type: "text", text: "Resource reload requested. It will run after this response settles." }]);
  await expect(a.run()).rejects.toThrow("new user prompt");
  await flush();
  expect(a.request).not.toHaveBeenCalled();
  a.emit("agent_before_settle", { outcome: "completed" });
  a.settle();
  expect(a.request).not.toHaveBeenCalled();
  await flush();
  expect(a.request).toHaveBeenCalledExactlyOnceWith("requesting-thread", expect.any(Function), true);
  expect(b.request).not.toHaveBeenCalled();
  const [, current] = a.request.mock.calls[0]!;
  expect(current()).toBe(true);
  a.settle();
  await flush();
  expect(a.request).toHaveBeenCalledTimes(1);
  a.start();
  expect(current()).toBe(false);
});

it.each(["aborted", "failed", "shutdown", "superseded", "continued", "queued", "busy", "opening cancelled"])(
  "discards %s requests before host invocation", async reason => {
    const s = fixture();
    s.start();
    await s.run();
    if (reason === "failed") s.emit("agent_before_settle", { outcome: "error" });
    s.settle(reason === "aborted");
    if (reason === "shutdown") s.emit("session_shutdown");
    if (reason === "superseded") s.start();
    if (reason === "continued") s.emit("agent_start");
    if (reason === "queued") s.state.pending = true;
    if (reason === "busy") s.state.idle = false;
    if (reason === "opening cancelled") s.abort.abort();
    await flush();
    expect(s.request).not.toHaveBeenCalled();
  },
);

it("supports model-free command recovery but refuses busy or queued sessions", async () => {
  const s = fixture();
  await s.command();
  s.state.idle = true;
  s.state.pending = true;
  await s.command();
  await flush();
  expect(s.request).not.toHaveBeenCalled();
  expect(s.notify).toHaveBeenCalledTimes(2);
  expect(s.notify).toHaveBeenCalledWith("pi-desktop:notify", { type: "warning", message: "Thread is not idle. Wait for the current operation to finish." });
  s.state.pending = false;
  await s.command();
  await flush();
  expect(s.request).toHaveBeenCalledExactlyOnceWith("origin", expect.any(Function), false);
});
