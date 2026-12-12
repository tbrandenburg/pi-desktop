import { expect, it, vi } from "vitest";
import type { ExtensionFactory, ExtensionToolContext, ToolDefinition } from "@earendil-works/pi-coding-agent";
import { createDesktopMenu } from "./desktop-menu.mjs";
import { createLiveUiExtension } from "./live-ui.mjs";

type Api = Parameters<ExtensionFactory>[0];
function fixture() {
  const changed = vi.fn();
  const registry = createDesktopMenu(changed, vi.fn());
  function session(id: string) {
    const events = new Map<string, (value: unknown) => void>();
    const lifecycle = new Map<string, (...args: unknown[]) => void>();
    let tool: ToolDefinition | undefined;
    const ctx = { sessionManager: { getSessionId: () => id }, isIdle: () => false };
    const pi = {
      events: { on: (name: string, cb: (value: unknown) => void) => events.set(name, cb) },
      on: (name: string, cb: (...args: unknown[]) => void) => lifecycle.set(name, cb),
      registerTool: (definition: ToolDefinition) => { tool = definition; },
      getCommands: () => [],
    } as unknown as Api;
    void registry.factory(pi);
    void createLiveUiExtension(registry.runLiveUi)(pi);
    lifecycle.get("session_start")!({}, ctx);
    return {
      tool: tool!,
      emit: (name: string, value: unknown) => events.get(name)!(value),
      shutdown: () => lifecycle.get("session_shutdown")!(),
      run: async (input: unknown, signal?: AbortSignal) =>
        (await tool!.execute("test", input, signal, undefined, ctx as unknown as ExtensionToolContext)).content[0],
    };
  }
  return { registry, changed, session };
}

it("updates the selected session while busy and isolates agent and extension contributions", async () => {
  const { registry, session, changed } = fixture();
  const a = session("a"), b = session("b");
  registry.select("a");
  a.emit("pi-desktop:widget", { id: "project", lines: ["Extension"] });
  a.emit("pi-desktop:status", { id: "git", text: "Extension status" });
  a.emit("pi-desktop:prompt", { id: "review", label: "Extension prompt", text: "Extension draft" });
  const before = changed.mock.calls.length;
  await a.run({ operation: "widget", id: "project", location: "right-sidebar", lines: ["Agent"] });
  expect(changed.mock.calls.length).toBe(before + 1);
  await a.run({ operation: "status", id: "git", text: "Agent status" });
  await a.run({ operation: "prompt", id: "review", label: "Agent prompt", text: "Agent draft" });
  a.emit("pi-desktop:widget", { id: "live-ui:project", lines: null });
  a.emit("pi-desktop:status", { id: "live-ui:git", text: null });
  a.emit("pi-desktop:prompt", { id: "live-ui:review", text: null });
  expect(registry.actions().widgets).toEqual([
    { id: "project", title: "project", lines: ["Extension"], location: "sidebar" },
    { id: "live-ui:project", title: "project", lines: ["Agent"], location: "right-sidebar" },
  ]);
  const result = await a.run({ operation: "list" });
  expect(result).toEqual({ type: "text", text: JSON.stringify({
    widgets: [{ id: "project", title: "project", lines: ["Agent"], location: "right-sidebar" }],
    statuses: [{ id: "git", text: "Agent status" }],
    prompts: [{ id: "review", label: "Agent prompt", text: "Agent draft" }],
  }) });
  registry.select("b");
  expect(registry.actions().widgets).toEqual([]);
  const revision = registry.actions().revision;
  await a.run({ operation: "widget", id: "project", location: "header", lines: ["Moved"], collapsible: true });
  expect(registry.actions().revision).toBe(revision);
  await b.run({ operation: "widget", id: "project", lines: ["Other"] });
  registry.select("a");
  expect(registry.actions().widgets[1]).toMatchObject({ location: "header", lines: ["Moved"], collapsible: true });
  await a.run({ operation: "reset" });
  expect(registry.actions()).toMatchObject({
    widgets: [{ id: "project", lines: ["Extension"] }],
    statuses: [{ id: "git", text: "Extension status" }],
    prompts: [{ id: "review", text: "Extension draft" }],
  });
  registry.select("b");
  expect(registry.actions().widgets[0]?.lines).toEqual(["Other"]);
  b.shutdown();
  expect(registry.actions().widgets).toEqual([]);
  await expect(b.run({ operation: "reset" })).rejects.toThrow("No live desktop session");
});

it("validates exact operations, respects shared limits, supports removal, and rejects aborted calls", async () => {
  const { registry, session } = fixture();
  const a = session("a");
  registry.select("a");
  expect(a.tool.name).toBe("live_ui");
  for (const invalid of [
    { operation: "reset", id: "x" },
    { operation: "list", text: "x" },
    { operation: "widget", id: "bad id", lines: ["x"] },
    { operation: "widget", id: "x", lines: ["x"], actions: [] },
    { operation: "widget", id: "x", lines: ["x"], text: "bad" },
    { operation: "widget", id: "x", location: "menu", lines: ["x"] },
    { operation: "status", id: "x", text: "x".repeat(161) },
    { operation: "prompt", id: "x", label: "x", text: " " },
    { operation: "widget", id: "x".repeat(128), lines: ["x"] },
  ]) await expect(a.run(invalid)).rejects.toThrow();
  expect(registry.actions()).toMatchObject({ widgets: [], statuses: [], prompts: [] });
  await expect(a.run({ operation: "status", id: "x", text: "x" }, AbortSignal.abort())).rejects.toThrow();
  for (let i = 0; i < 15; i++) a.emit("pi-desktop:widget", { id: "ext" + i, lines: ["x"] });
  await a.run({ operation: "widget", id: "x", lines: ["x"] });
  await expect(a.run({ operation: "widget", id: "y", lines: ["x"] })).rejects.toThrow("limit");
  await a.run({ operation: "widget", id: "x", lines: ["Updated"] });
  expect(registry.actions().widgets.at(-1)?.lines).toEqual(["Updated"]);
  await a.run({ operation: "widget", id: "x", lines: null });
  await a.run({ operation: "widget", id: "x", lines: null });
  await a.run({ operation: "status", id: "x", text: "x" });
  await a.run({ operation: "status", id: "x", text: null });
  await a.run({ operation: "prompt", id: "x", label: "x", text: "x" });
  await a.run({ operation: "prompt", id: "x", text: null });
  expect(registry.actions().widgets).toHaveLength(15);
  expect(registry.actions()).toMatchObject({ statuses: [], prompts: [] });
});
