import { expect, it, vi } from "vitest";
import { createAppsSession } from "./session.mjs";
import { APP_MIME, type AppsLink } from "./types.mjs";

const link = (request: AppsLink["request"] = vi.fn(async () => ({})), hidden: AppsLink["hidden"] = () => false): AppsLink => ({
  request, hidden,
  tools: new Map([
    ["show", { resourceUri: "ui://demo/app", visibility: ["model", "app"], explicitApp: false }],
    ["bump", { visibility: ["app"], explicitApp: true }],
    ["secret_model", { visibility: ["model"], explicitApp: false }],
  ]),
});
const bound = (request?: AppsLink["request"]) => {
  const session = createAppsSession();
  session.link("demo", link(request));
  session.recordResult("demo", "show", { b: 2, a: 1 }, { content: [], structuredContent: { n: 1 }, _meta: { private: true } });
  session.onToolResult({ toolCallId: "call-1", input: { a: 1, b: 2 }, details: { server: "demo", tool: "show" } });
  return session;
};

it("given a tool announcing a ui resource when its result arrives then the call is described without private metadata", async () => {
  const session = bound(vi.fn(async () => ({ contents: [{ uri: "ui://demo/app", mimeType: APP_MIME, text: "<p>x</p>" }] })));
  expect(session.describe("call-1")).toEqual({ resourceUri: "ui://demo/app" });
  const app = await session.readApp("call-1", "ui://demo/app");
  expect(app).toEqual({ html: "<p>x</p>", input: { a: 1, b: 2 }, result: { content: [], structuredContent: { n: 1 } } });
});

it("given a tool without ui metadata or mismatched arguments when results arrive then no app is recorded", () => {
  const session = createAppsSession();
  session.link("demo", link());
  session.recordResult("demo", "bump", {}, { content: [] });
  session.onToolResult({ toolCallId: "c", input: {}, details: { server: "demo", tool: "bump" } });
  session.recordResult("demo", "show", { a: 1 }, { content: [] });
  session.onToolResult({ toolCallId: "d", input: { a: 2 }, details: { server: "demo", tool: "show" } });
  session.onToolResult({ toolCallId: "e", input: {}, details: undefined });
  expect(["c", "d", "e"].map(id => session.describe(id))).toEqual([undefined, undefined, undefined]);
});

it("given an announced app when another uri, mime type or unknown call is requested then it is rejected", async () => {
  const wrongMime = bound(vi.fn(async () => ({ contents: [{ uri: "ui://demo/app", mimeType: "text/html", text: "x" }] })));
  await expect(wrongMime.readApp("call-1", "ui://demo/other")).rejects.toThrow("not announced");
  await expect(wrongMime.readApp("call-1", "ui://demo/app")).rejects.toThrow("Unsupported MCP app resource type");
  await expect(wrongMime.readApp("nope", "ui://demo/app")).rejects.toThrow("Unknown MCP app tool call");
});

it("given base64 content when the app is read then it is decoded and empty content is rejected", async () => {
  const blob = bound(vi.fn(async () => ({ contents: [{ uri: "ui://demo/app", mimeType: APP_MIME, blob: Buffer.from("<b>é</b>").toString("base64") }] })));
  expect((await blob.readApp("call-1", "ui://demo/app")).html).toBe("<b>é</b>");
  const empty = bound(vi.fn(async () => ({ contents: [{ uri: "ui://demo/app", mimeType: APP_MIME }] })));
  await expect(empty.readApp("call-1", "ui://demo/app")).rejects.toThrow("no content");
});

it("given tool visibility when an app calls tools then only app-visible tools of the same server run and _meta is stripped", async () => {
  const request = vi.fn(async () => ({ content: [{ type: "text", text: "ok" }], _meta: { hidden: 1 } }));
  const session = bound(request);
  expect(await session.callTool("call-1", "bump", { x: 1 })).toEqual({ content: [{ type: "text", text: "ok" }] });
  expect(request).toHaveBeenCalledWith("tools/call", { name: "bump", arguments: { x: 1 } });
  await expect(session.callTool("call-1", "secret_model", {})).rejects.toThrow("not available to apps");
  await expect(session.callTool("call-1", "other_server_tool", {})).rejects.toThrow("not available to apps");
  expect(request).toHaveBeenCalledTimes(1);
});

it("given identical concurrent calls when their results finish then no app is bound (fail closed)", () => {
  const session = createAppsSession();
  session.link("demo", link());
  session.recordResult("demo", "show", { a: 1 }, { content: [], structuredContent: { who: "first" } });
  session.recordResult("demo", "show", { a: 1 }, { content: [], structuredContent: { who: "second" } });
  session.onToolResult({ toolCallId: "x", input: { a: 1 }, details: { server: "demo", tool: "show" } });
  session.onToolResult({ toolCallId: "y", input: { a: 1 }, details: { server: "demo", tool: "show" } });
  expect([session.describe("x"), session.describe("y")]).toEqual([undefined, undefined]);
});

it("given out-of-order completions of different calls when results bind then each tool call gets its own result", async () => {
  const read = vi.fn(async () => ({ contents: [{ uri: "ui://demo/app", mimeType: APP_MIME, text: "x" }] }));
  const session = createAppsSession();
  session.link("demo", link(read));
  session.recordResult("demo", "show", { n: 2 }, { structuredContent: { n: 2 } });
  session.recordResult("demo", "show", { n: 1 }, { structuredContent: { n: 1 } });
  session.onToolResult({ toolCallId: "one", input: { n: 1 }, details: { server: "demo", tool: "show" } });
  session.onToolResult({ toolCallId: "two", input: { n: 2 }, details: { server: "demo", tool: "show" } });
  expect((await session.readApp("one", "ui://demo/app")).result).toEqual({ structuredContent: { n: 1 } });
  expect((await session.readApp("two", "ui://demo/app")).result).toEqual({ structuredContent: { n: 2 } });
});

it("given stale unmatched results when more than the cap are recorded then memory stays bounded and a fresh call still binds", () => {
  const session = createAppsSession();
  session.link("demo", link());
  for (let i = 0; i < 500; i++) session.recordResult("demo", "other", { i }, { content: [] });
  session.recordResult("demo", "show", {}, { content: [] });
  session.onToolResult({ toolCallId: "fresh", input: {}, details: { server: "demo", tool: "show" } });
  expect(session.describe("fresh")).toBeDefined();
});

it("given a hidden or disabled tool when its result or an app call arrives then it fails closed", async () => {
  const hiddenResult = createAppsSession();
  hiddenResult.link("demo", link(undefined, tool => tool === "show"));
  hiddenResult.recordResult("demo", "show", {}, { content: [] });
  hiddenResult.onToolResult({ toolCallId: "h", input: {}, details: { server: "demo", tool: "show" } });
  expect(hiddenResult.describe("h")).toBeUndefined();
  const hiddenTool = createAppsSession();
  const request = vi.fn(async () => ({}));
  hiddenTool.link("demo", link(request, tool => tool === "bump"));
  hiddenTool.recordResult("demo", "show", {}, { content: [] });
  hiddenTool.onToolResult({ toolCallId: "ok", input: {}, details: { server: "demo", tool: "show" } });
  await expect(hiddenTool.callTool("ok", "bump", {})).rejects.toThrow("not available to apps");
  expect(request).not.toHaveBeenCalled();
});

it("given a failing server when an app request runs then the guest-bound error is generic and detail stays main-side", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const session = bound(vi.fn(async () => { throw Object.assign(new Error("/home/secret/path token=SECRET123"), { code: -32000 }); }));
  await expect(session.callTool("call-1", "bump", {})).rejects.toThrow(/^Request failed$/);
  await expect(session.readApp("call-1", "ui://demo/app")).rejects.toThrow(/^Request failed$/);
  expect(warn).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(warn.mock.calls)).not.toMatch(/secret|SECRET123/i);
  warn.mockRestore();
});

it("given a closed connection when an app is used then it fails, and dispose clears all state", async () => {
  const session = createAppsSession();
  const current = link();
  session.link("demo", current);
  session.recordResult("demo", "show", {}, { content: [] });
  session.onToolResult({ toolCallId: "c", input: {}, details: { server: "demo", tool: "show" } });
  session.unlink("demo", link());
  await expect(session.callTool("c", "bump", {})).resolves.toBeDefined();
  session.unlink("demo", current);
  await expect(session.callTool("c", "bump", {})).rejects.toThrow("connection is unavailable");
  session.dispose();
  expect(session.describe("c")).toBeUndefined();
});

it("given more than 100 app calls when recorded then the oldest is evicted and oversized resources are refused", async () => {
  const session = createAppsSession();
  const big = "x".repeat(5_000_001);
  session.link("demo", link(vi.fn(async () => ({ contents: [{ uri: "ui://demo/app", mimeType: APP_MIME, text: big }] }))));
  for (let i = 0; i < 101; i++) {
    session.recordResult("demo", "show", { i }, { content: [] });
    session.onToolResult({ toolCallId: "c" + i, input: { i }, details: { server: "demo", tool: "show" } });
  }
  expect(session.describe("c0")).toBeUndefined();
  expect(session.describe("c100")).toBeDefined();
  await expect(session.readApp("c100", "ui://demo/app")).rejects.toThrow("too large");
});

it("given an implicit-visibility tool when a guest calls it then it is refused while an explicit app tool runs", async () => {
  const request = vi.fn(async () => ({ content: [] }));
  const session = bound(request);
  await expect(session.callTool("call-1", "show", {})).rejects.toThrow("not available to apps");
  await expect(session.callTool("call-1", "secret_model", {})).rejects.toThrow("not available to apps");
  expect(request).not.toHaveBeenCalled();
  await expect(session.callTool("call-1", "bump", {})).resolves.toEqual({ content: [] });
});

it("given an unmatched finished result when the agent run ends then a later identical call binds unambiguously", () => {
  const session = createAppsSession();
  session.link("demo", link());
  session.recordResult("demo", "show", { a: 1 }, { content: [], structuredContent: { stale: true } });
  session.clearPending();
  session.recordResult("demo", "show", { a: 1 }, { content: [], structuredContent: { fresh: true } });
  session.onToolResult({ toolCallId: "later", input: { a: 1 }, details: { server: "demo", tool: "show" } });
  expect(session.describe("later")).toBeDefined();
});
