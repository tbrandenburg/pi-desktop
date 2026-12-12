import { expect, it, vi } from "vitest";
import { createAppsSession } from "./session.mjs";
import { APP_MIME, type AppsLink } from "./types.mjs";

const link = (request: AppsLink["request"] = vi.fn(async () => ({}))): AppsLink => ({
  request,
  tools: new Map([
    ["show", { resourceUri: "ui://demo/app", visibility: ["model", "app"] }],
    ["bump", { visibility: ["app"] }],
    ["secret_model", { visibility: ["model"] }],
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

it("given an app-only tool when the model calls it then the call is hidden from the model", () => {
  const session = bound();
  expect(session.hidesFromModel("mcp__demo__bump")).toBe(true);
  expect(session.hidesFromModel("mcp__demo__show")).toBe(false);
  expect(session.hidesFromModel("bash")).toBe(false);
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
