import { expect, it } from "vitest";
import { createNativeApps } from "./native-apps.mjs";
const data = { id: "demo", location: "right-sidebar", html: "<h1>demo</h1>" };
const result = { content: [{ type: "text", text: "ok" }], structuredContent: { count: 7 } };
it("validates contributions, preserves a single app and keeps HTML/handlers out of the descriptor", () => {
  const host = createNativeApps();
  expect(host.change(undefined, { ...data, location: "footer" })).toBeUndefined();
  expect(host.change(undefined, { ...data, html: "x".repeat(262145) })).toBeUndefined();
  expect(host.change(undefined, { ...data, tools: { nope: "not a handler" } })).toBeUndefined();
  expect(host.change(undefined, { ...data, id: "live-ui:demo" })).toBeUndefined();
  const app = host.change(undefined, { ...data, tools: { refresh: () => result } })!;
  expect(host.descriptor(app)).toEqual({ id: "demo", title: "demo", version: 1 });
  expect(host.change(app, { ...data, id: "other" })).toBe(app);
  expect(host.change(app, { id: "other", html: null })).toBe(app);
  expect(host.change(app, data)?.version).toBe(2);
  expect(host.change(app, { id: "demo", html: null })).toBeUndefined();
});
it("serves bounded opaque documents and rejects stale leases and unauthorized handlers", async () => {
  const host = createNativeApps();
  const app = host.change(undefined, { ...data, tools: { refresh: () => result } })!;
  const generation = host.frames.generation();
  const { url } = host.open("one", app, app.version, generation);
  expect(await host.frames.serve(url).text()).toBe(data.html);
  expect(host.frames.serve(url).headers.get("content-security-policy")).toContain("sandbox allow-scripts");
  expect(host.frames.serve(url).headers.get("content-security-policy")).toContain("connect-src 'none'");
  await expect(host.call("one", url, app, () => true, "refresh", "{}")).resolves.toEqual(result);
  for (const [thread, name, idle] of [["two", "refresh", true], ["one", "constructor", true], ["one", "refresh", false]] as const) {
    await expect(host.call(thread, url, app, () => idle, name, "{}")).rejects.toThrow("Tool not available");
  }
  expect(() => host.open("one", app, app.version, generation)).toThrow("Tool not available");
  host.release("two", url);
  expect(host.frames.serve(url).status).toBe(200);
  host.release("one", url);
  expect(host.frames.serve(url).status).toBe(404);
  await expect(host.call("one", url, app, () => true, "refresh", "{}")).rejects.toThrow();
});
it("does not deliver an async result after teardown or admit parallel handler calls", async () => {
  const host = createNativeApps();
  let finish!: (value: unknown) => void;
  const app = host.change(undefined, { ...data, tools: { refresh: () => new Promise(resolve => { finish = resolve; }) } })!;
  const { url } = host.open("one", app, app.version, host.frames.generation());
  const pending = host.call("one", url, app, () => true, "refresh", "{}");
  await expect(host.call("one", url, app, () => true, "refresh", "{}")).rejects.toThrow("Tool not available");
  host.clear();
  finish(result);
  await expect(pending).rejects.toThrow("Request failed");
  expect(host.frames.serve(url).status).toBe(404);
});
it("sanitizes handler failures and rejects non-MCP results", async () => {
  const host = createNativeApps();
  const app = host.change(undefined, { ...data, tools: { broken: () => { throw new Error("private"); }, invalid: () => ({ secret: "private" }) } })!;
  const { url } = host.open("one", app, app.version, host.frames.generation());
  for (const name of ["broken", "invalid"]) await expect(host.call("one", url, app, () => true, name, "{}")).rejects.toThrow(/^Request failed$/);
});
