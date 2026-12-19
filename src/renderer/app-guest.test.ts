import { expect, it, vi } from "vitest";
import "./app-bridge-config";
import { JSONRPCMessageSchema } from "@modelcontextprotocol/core";
import { createGuestHost } from "./app-guest";
import type { GuestAppearance } from "./desktop-theme";
import { createFrameTransport, type FrameTransport } from "./app-frame-transport";

function fixture(hasTools = true, callTool = vi.fn(async (_name: string, _args: string): Promise<Record<string, unknown>> => ({ content: [] })), styles?: GuestAppearance["styles"]) {
  const post = vi.fn<FrameTransport["send"]>(async () => {});
  const transport: FrameTransport = {
    start: async () => {}, send: post, close: async () => { transport.onclose?.(); },
  };
  const resize = vi.fn();
  const host = createGuestHost({ theme: "dark", styles, hasTools, transport, callTool, resize });
  const deliver = (message: Record<string, unknown>) => transport.onmessage?.(JSONRPCMessageSchema.parse({ jsonrpc: "2.0", ...message }));
  const reply = async (id: number) => {
    await vi.waitFor(() => expect(post.mock.calls.some(([m]) => "id" in m && m.id === id)).toBe(true));
    return post.mock.calls.find(([m]) => "id" in m && m.id === id)![0];
  };
  const initialize = async () => {
    await host.ready;
    deliver({ id: 1, method: "ui/initialize", params: { protocolVersion: "2026-01-26", appInfo: { name: "test", version: "1" }, appCapabilities: {} } });
    const response = await reply(1);
    expect(response).toMatchObject({ result: { protocolVersion: "2026-01-26", hostCapabilities: hasTools ? { serverTools: {} } : {} } });
    deliver({ method: "ui/notifications/initialized" });
    // The SDK dispatches notifications asynchronously. Drain that event's
    // microtasks before sending the next message, as browser postMessage does.
    await new Promise<void>(resolve => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => { channel.port1.close(); channel.port2.close(); resolve(); };
      channel.port2.postMessage(null);
    });
    return response;
  };
  const call = (id: number, args: unknown = { days: 7 }) => deliver({ id, method: "tools/call", params: { name: "refresh", arguments: args } });
  return { host, post, deliver, reply, initialize, call, callTool, resize };
}

it("uses the official handshake, bounds sizing and rejects calls before initialization or with invalid arguments", async () => {
  const f = fixture();
  try {
    await f.host.ready;
    f.call(9);
    expect(await f.reply(9)).toHaveProperty("error");
    expect(f.callTool).not.toHaveBeenCalled();
    await f.initialize();
    f.call(2);
    expect(await f.reply(2)).toMatchObject({ result: { content: [] } });
    expect(f.callTool).toHaveBeenCalledWith("refresh", '{"days":7}');
    f.call(3, []);
    expect(await f.reply(3)).toHaveProperty("error");
    f.call(4, { value: "x".repeat(16385) });
    expect(await f.reply(4)).toHaveProperty("error");
    expect(f.callTool).toHaveBeenCalledTimes(1);
    f.deliver({ method: "ui/notifications/size-changed", params: { width: 100, height: 10000 } });
    await vi.waitFor(() => expect(f.resize).toHaveBeenCalledWith(800));
  } finally { await f.host.close(); }
});

it("does not grant tools, external links or model context to a standalone view", async () => {
  const f = fixture(false);
  try {
    await f.initialize();
    f.call(2);
    expect(await f.reply(2)).toHaveProperty("error");
    f.deliver({ id: 3, method: "ui/open-link", params: { url: "https://example.invalid" } });
    expect(await f.reply(3)).toHaveProperty("error");
    f.deliver({ id: 4, method: "ui/update-model-context", params: {} });
    expect(await f.reply(4)).toHaveProperty("error");
    expect(f.callTool).not.toHaveBeenCalled();
  } finally { await f.host.close(); }
});

it("serializes authorized calls and sanitizes backend failures", async () => {
  let reject!: (reason: Error) => void;
  const callTool = vi.fn((_name: string, _args: string) => new Promise<Record<string, unknown>>((_resolve, fail) => { reject = fail; }));
  const f = fixture(true, callTool);
  try {
    await f.initialize();
    f.call(2);
    await vi.waitFor(() => expect(callTool).toHaveBeenCalledTimes(1));
    f.call(3);
    expect(await f.reply(3)).toMatchObject({ error: { message: "Tool not available" } });
    reject(new Error("private details"));
    expect(await f.reply(2)).toMatchObject({ error: { message: "Request failed" } });
  } finally { await f.host.close(); }
});

it("frame transport accepts only the current opaque source and strips private error details", async () => {
  let listener: ((e: MessageEvent) => void) | undefined;
  const host = {
    addEventListener: vi.fn((_type, fn) => { listener = fn; }),
    removeEventListener: vi.fn(() => { listener = undefined; }),
  } as unknown as Window;
  const target = { postMessage: vi.fn() } as unknown as Window;
  const transport = createFrameTransport(target, host);
  const onmessage = vi.fn();
  transport.onmessage = onmessage;
  const data = { jsonrpc: "2.0", id: 1, method: "ping" };
  const receive = (source: unknown, origin: string, value: unknown) =>
    listener?.({ source, origin, data: value } as MessageEvent);
  await transport.start();
  receive({}, "null", data);
  receive(target, "file://", data);
  receive(target, "null", { nonsense: true });
  receive(target, "null", { ...data, params: { large: "x".repeat(65537) } });
  expect(onmessage).not.toHaveBeenCalled();
  receive(target, "null", data);
  expect(onmessage).toHaveBeenCalledExactlyOnceWith(data);
  await transport.send({ jsonrpc: "2.0", id: 1, error: { code: -32603, message: "secret", data: { private: true } } });
  expect(target.postMessage).toHaveBeenCalledExactlyOnceWith({ jsonrpc: "2.0", id: 1, error: { code: -32603, message: "Request failed" } }, "*");
  await transport.close();
  receive(target, "null", data);
  await transport.send({ jsonrpc: "2.0", id: 1, result: {} });
  expect(target.postMessage).toHaveBeenCalledTimes(1);
  expect(onmessage).toHaveBeenCalledTimes(1);
});

it("publishes standard styles at handshake, catches up pre-initialization changes, updates without reconnecting and stops after close", async () => {
  const appearance = (theme: "light" | "dark", color: string): GuestAppearance => ({
    theme, styles: { variables: { "--color-background-primary": color } as NonNullable<NonNullable<GuestAppearance["styles"]>["variables"]> },
  });
  const initial = appearance("dark", "#112233"), next = appearance("light", "#faf6ee"), changed = appearance("dark", "#202830");
  const f = fixture(true, undefined, initial.styles);
  const notifications = () => f.post.mock.calls.map(([m]) => m).filter(m => "method" in m && m.method === "ui/notifications/host-context-changed");
  try {
    await f.host.ready;
    f.host.setAppearance(next);
    expect(notifications()).toEqual([]);
    const response = await f.initialize();
    expect(response).toMatchObject({ result: { hostContext: initial } });
    await vi.waitFor(() => expect(notifications()).toHaveLength(1));
    expect(notifications()[0]).toMatchObject({ params: next });
    f.host.setAppearance(changed);
    await vi.waitFor(() => expect(notifications()).toHaveLength(2));
    expect(notifications()[1]).toMatchObject({ params: changed });
    f.host.setAppearance(changed);
    f.call(10);
    expect(await f.reply(10)).toMatchObject({ result: { content: [] } });
    expect(notifications()).toHaveLength(2);
  } finally { await f.host.close(); }
  f.host.setAppearance(next);
  expect(notifications()).toHaveLength(2);
});
