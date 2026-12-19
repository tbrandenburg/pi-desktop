import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { createPiNodeClient, getPiThreadSupervisor } from "@assistant-ui/react-pi/node";
import { createWorkspaceHandlers } from "./workspace-client.mjs";

describe("Electron workspace authorization with real Pi sessions", () => {
  let root: string;
  let workspace: string;
  let other: string;
  let localId: string;
  let foreignId: string;
  let guarded: ReturnType<typeof createWorkspaceHandlers>;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "pi-desktop-scope-"));
    workspace = join(root, "local");
    other = join(root, "foreign");
    const agentDir = join(root, "agent");
    await Promise.all([workspace, other, agentDir].map(p => mkdir(p, { recursive: true })));
    function seed(cwd: string, title: string) {
      // Pi 1.10's documented session location for this absolute cwd.
      const dir = join(agentDir, "sessions", "--" + cwd.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-") + "--");
      const session = SessionManager.create(cwd, dir);
      session.appendMessage({ role: "user", content: title, timestamp: Date.now() });
      session.appendSessionInfo(title);
      return session.getSessionId();
    }
    localId = seed(workspace, "local fixture");
    foreignId = seed(other, "foreign fixture");
    guarded = createWorkspaceHandlers(createPiNodeClient({ workspacePath: workspace, agentDir }), workspace);
  });
  afterAll(async () => {
    await getPiThreadSupervisor().dispose();
    if (root) await rm(root, { recursive: true, force: true });
  });

  it("lists and reads only the selected workspace's real saved session", async () => {
    const list = await guarded.handlers.listThreads();
    expect(list.map(t => t.id)).toEqual([localId]);
    const snapshot = await guarded.handlers.getThread(localId);
    expect(snapshot.metadata.workspacePath).toBe(workspace);
    expect(snapshot.messages.some(m => m.role === "user" && JSON.stringify(m.content).includes("local fixture"))).toBe(true);
    await expect(guarded.handlers.getThread(foreignId)).rejects.toThrow("Thread not in selected workspace");
  });

  it("denies renderer-provided workspace and foreign thread IDs for every operation", async () => {
    const h = guarded.handlers;
    await expect(h.listThreads({ workspacePath: other })).rejects.toThrow("Workspace not selected");
    await expect(h.createThread({ workspacePath: other })).rejects.toThrow("Workspace not selected");
    await expect(h.getAvailableModels({ workspacePath: other })).rejects.toThrow("Workspace not selected");
    for (const call of [
      () => h.sendMessage(foreignId, { content: "no" }),
      () => h.cancelRun(foreignId),
      () => h.clearQueue(foreignId),
      () => h.getAvailableModels({ threadId: foreignId }),
      () => h.setModel(foreignId, { provider: "x", modelId: "x" }),
      () => h.setThinkingLevel(foreignId, "low"),
      () => h.renameThread(foreignId, "no"),
      () => h.archiveThread(foreignId),
      () => h.unarchiveThread(foreignId),
      () => h.deleteThread(foreignId),
      () => h.respondToHostUiRequest(foreignId, { requestId: "x", confirmed: true }),
    ]) await expect(call()).rejects.toThrow("Thread not in selected workspace");
    expect((await h.listThreads({ includeArchived: true })).map(t => t.id)).toEqual([localId]);
  });

  it("rejects foreign, archived and concurrently used threads before resource eviction", async () => {
    const operation = async () => { throw new Error("Unexpected eviction"); };
    await expect(guarded.reload(foreignId, operation)).rejects.toThrow("Thread not in selected workspace");
    await guarded.handlers.archiveThread(localId);
    await expect(guarded.reload(localId, operation)).rejects.toThrow("Thread is not idle");
    await guarded.handlers.unarchiveThread(localId);

    let release!: () => void;
    let entered!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    const ready = new Promise<void>(resolve => { entered = resolve; });
    const running = guarded.guard(localId, async () => { entered(); await pending; });
    await ready;
    await expect(guarded.reload(localId, operation)).rejects.toThrow("Thread is in use");
    release();
    await running;

    await guarded.reload(localId, async () => {
      await expect(guarded.handlers.sendMessage(localId, { content: "no" })).rejects.toThrow("Thread resources are reloading");
      await expect(guarded.reload(localId, operation)).rejects.toThrow("Thread is in use");
    });
    expect((await guarded.handlers.getThread(localId)).metadata.id).toBe(localId);
  });

  it("rejects malformed or extra renderer payloads before forwarding to Pi", async () => {
    const h = guarded.handlers;
    await expect(h.getThread("")).rejects.toThrow();
    await expect(h.listThreads({ workspacePath: workspace, unexpected: true } as never)).rejects.toThrow();
    await expect(h.sendMessage(localId, { content: "no", attachments: [] })).rejects.toThrow();
    await expect(h.setModel(localId, { provider: "", modelId: "" })).rejects.toThrow();
    await expect(h.setThinkingLevel(localId, "invalid" as never)).rejects.toThrow();
    await expect(h.respondToHostUiRequest(localId, { requestId: "", confirmed: true })).rejects.toThrow();
    expect((await h.getThread(localId)).metadata.id).toBe(localId);
  });
});
