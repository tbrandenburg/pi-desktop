import { expect, it } from "vitest";
import { createNativeApps, type NativeAppState } from "./native-apps.mjs";
import { MAX_NATIVE_APPS } from "../shared/native-apps.js";
import { actionLocations } from "../shared/desktop-actions.js";
const data = { id: "demo", location: "right-sidebar", html: "<h1>demo</h1>" };
const result = { content: [{ type: "text", text: "ok" }], structuredContent: { count: 7 } };
it("validates all existing locations, bounds contributions and keeps HTML/handlers out of descriptors", () => {
  const host = createNativeApps(), state: NativeAppState = new Map();
  for (const raw of [{ ...data, location: "invalid" }, { ...data, html: "x".repeat(262145) }, { ...data, tools: { nope: "not a handler" } }, { ...data, id: "live-ui:demo" }])
    expect(host.change(state, raw)).toBe(false);
  for (const location of actionLocations) {
    expect(host.change(state, { ...data, id: location, location })).toBe(true);
    expect(host.descriptor(state.get(location)!)).toMatchObject({ id: location, title: location, location });
  }
  for (let i = state.size; i < MAX_NATIVE_APPS; i++) expect(host.change(state, { ...data, id: "extra-" + i })).toBe(true);
  expect(state.size).toBe(MAX_NATIVE_APPS);
  expect(host.change(state, data)).toBe(false);
  expect(host.change(state, { ...data, id: "sidebar", title: "Moved", tools: { refresh: () => result } })).toBe(true);
  expect(host.descriptor(state.get("sidebar")!)).toEqual({ id: "sidebar", title: "Moved", location: "right-sidebar", version: MAX_NATIVE_APPS + 1 });
  expect(host.change(state, { id: "sidebar", html: null })).toBe(true);
  expect(host.change(state, data)).toBe(true);
  expect(host.change(state, { id: "missing", html: null })).toBe(false);
});
function add(host: ReturnType<typeof createNativeApps>, state: NativeAppState, raw: typeof data & { tools?: Record<string, (args: Record<string, unknown>) => unknown> }) {
  expect(host.change(state, raw)).toBe(true);
  return state.get(raw.id)!;
}
it("serves bounded opaque documents and rejects stale leases and unauthorized handlers", async () => {
  const host = createNativeApps(), state: NativeAppState = new Map();
  const app = add(host, state, { ...data, tools: { refresh: () => result } })!;
  const ticket = host.beginOpen(state, app.version);
  const { url } = host.open("one", state, app.version, ticket);
  const response = host.frames.serve(url);
  expect(response.status).toBe(200);
  expect(await response.text()).toBe(data.html);
  expect(response.headers.get("Connection-Allowlist")).toBe("()");
  expect(host.frames.serve("pi-desktop-app://missing/").status).toBe(404);
  expect(host.frames.serve(url).headers.get("content-security-policy")).toContain("sandbox allow-scripts");
  expect(host.frames.serve(url).headers.get("content-security-policy")).toContain("connect-src 'none'");
  await expect(host.call("one", url, state, () => true, "refresh", "{}")).resolves.toEqual(result);
  for (const [thread, name, idle] of [["two", "refresh", true], ["one", "constructor", true], ["one", "refresh", false]] as const) {
    await expect(host.call(thread, url, state, () => idle, name, "{}")).rejects.toThrow("Tool not available");
  }
  expect(() => host.open("one", state, app.version, ticket)).toThrow("Tool not available");
  host.release("two", url);
  expect(host.frames.serve(url).status).toBe(200);
  host.release("one", url);
  expect(host.frames.serve(url).status).toBe(404);
  await expect(host.call("one", url, state, () => true, "refresh", "{}")).rejects.toThrow();
});
it("does not deliver an async result after teardown or admit parallel handler calls", async () => {
  const host = createNativeApps(), state: NativeAppState = new Map();
  let finish!: (value: unknown) => void;
  const app = add(host, state, { ...data, tools: { refresh: () => new Promise(resolve => { finish = resolve; }) } })!;
  const { url } = host.open("one", state, app.version, host.beginOpen(state, app.version));
  const pending = host.call("one", url, state, () => true, "refresh", "{}");
  await expect(host.call("one", url, state, () => true, "refresh", "{}")).rejects.toThrow("Tool not available");
  host.clear();
  finish(result);
  await expect(pending).rejects.toThrow("Request failed");
  expect(host.frames.serve(url).status).toBe(404);
});
it("sanitizes handler failures and rejects non-MCP results", async () => {
  const host = createNativeApps(), state: NativeAppState = new Map();
  const app = add(host, state, { ...data, tools: { broken: () => { throw new Error("private"); }, invalid: () => ({ secret: "private" }) } })!;
  const { url } = host.open("one", state, app.version, host.beginOpen(state, app.version));
  for (const name of ["broken", "invalid"]) await expect(host.call("one", url, state, () => true, name, "{}")).rejects.toThrow(/^Request failed$/);
});

it("allows a newer pending open to survive old lease cleanup and denies out-of-order opens", () => {
  const host = createNativeApps(), state: NativeAppState = new Map();
  const app = add(host, state, data)!;
  const first = host.open("one", state, app.version, host.beginOpen(state, app.version));
  const older = host.beginOpen(state, app.version);
  const latest = host.beginOpen(state, app.version);
  // Collapse cleanup may arrive while the newer open awaits workspace ownership.
  host.release("one", first.url);
  expect(host.frames.serve(first.url).status).toBe(404);
  expect(() => host.open("one", state, app.version, older)).toThrow("Tool not available");
  const next = host.open("one", state, app.version, latest);
  host.release("one", first.url);
  expect(host.frames.serve(next.url).status).toBe(200);
  expect(() => host.open("one", state, app.version, older)).toThrow("Tool not available");
  const pending = host.beginOpen(state, app.version);
  host.clear();
  expect(() => host.open("one", state, app.version, pending)).toThrow("Tool not available");
  const replacement = add(host, state, { ...data, html: "<h1>New</h1>" });
  expect(host.beginOpen(state, app.version)).toBeUndefined();
  expect(() => host.open("one", state, replacement.version, pending)).toThrow("Tool not available");
});
it("revokes a navigating document and discards its pending result without touching a new lease", async () => {
  const host = createNativeApps(), state: NativeAppState = new Map();
  let finish!: (value: unknown) => void;
  const app = add(host, state, { ...data, tools: { refresh: () => new Promise(resolve => { finish = resolve; }) } })!;
  const first = host.open("one", state, app.version, host.beginOpen(state, app.version));
  const pending = host.call("one", first.url, state, () => true, "refresh", "{}");
  host.revokeDocument(first.url + "#anchor");
  expect(host.frames.serve(first.url).status).toBe(404);
  const next = host.open("one", state, app.version, host.beginOpen(state, app.version));
  host.revokeDocument(first.url);
  expect(host.frames.serve(next.url).status).toBe(200);
  // Remount cannot bypass the pending handler limit.
  await expect(host.call("one", next.url, state, () => true, "refresh", "{}")).rejects.toThrow("Tool not available");
  finish(result);
  await expect(pending).rejects.toThrow("Request failed");
  expect(host.frames.serve(next.url).status).toBe(200);
});

it("opens siblings independently, invalidates only replaced app and retains handler concurrency bounds across updates", async () => {
  const host = createNativeApps(), state: NativeAppState = new Map();
  let finish!: (value: unknown) => void;
  const a = add(host, state, { ...data, id: "a", tools: { hold: () => new Promise(resolve => { finish = resolve; }) } });
  const b = add(host, state, { ...data, id: "b", tools: { refresh: () => result } });
  const ta = host.beginOpen(state, a.version), tb = host.beginOpen(state, b.version);
  const fb = host.open("one", state, b.version, tb), fa = host.open("one", state, a.version, ta);
  const pending = host.call("one", fa.url, state, () => true, "hold", "{}");
  await expect(host.call("one", fb.url, state, () => true, "refresh", "{}")).resolves.toEqual(result);
  await expect(host.call("one", fa.url, state, () => true, "refresh", "{}")).rejects.toThrow("Tool not available");
  const next = add(host, state, { ...data, id: "a", location: "header", tools: { hold: () => result } });
  expect(host.frames.serve(fa.url).status).toBe(404);
  expect(host.frames.serve(fb.url).status).toBe(200);
  const fn = host.open("one", state, next.version, host.beginOpen(state, next.version));
  await expect(host.call("one", fn.url, state, () => true, "hold", "{}")).rejects.toThrow("Tool not available");
  finish(result);
  await expect(pending).rejects.toThrow("Request failed");
  await expect(host.call("one", fn.url, state, () => true, "hold", "{}")).resolves.toEqual(result);
  host.change(state, { id: "a", html: null });
  expect(host.frames.serve(fn.url).status).toBe(404);
  expect(host.frames.serve(fb.url).status).toBe(200);
  host.clear();
  expect(host.frames.size()).toBe(0);
});
