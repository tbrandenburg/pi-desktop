import { expect, it } from "vitest";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DefaultResourceLoader, SessionManager, SettingsManager } from "@earendil-works/pi-coding-agent";
import { createPiNodeClient, getPiThreadSupervisor } from "@assistant-ui/react-pi/node";
import { createDesktopMenu } from "./desktop-menu.mjs";

it("cleans resources and contributions when a cancelled or failed cold open is deleted", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-cancelled-resources-"));
  const cwd = join(root, "workspace"), agentDir = join(root, "agent");
  await Promise.all([cwd, agentDir].map(path => mkdir(path, { recursive: true })));
  const dir = join(agentDir, "sessions", "--" + cwd.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-") + "--");
  const pendingThread = () => {
    const saved = SessionManager.create(cwd, dir);
    saved.appendMessage({ role: "user", content: "Cancel pending open", timestamp: Date.now() });
    saved.appendSessionInfo("Cancel pending open");
    let release!: () => void, entered!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const starting = new Promise<void>(resolve => { entered = resolve; });
    return { id: saved.getSessionId(), gate, starting, entered, release };
  };
  const before = pendingThread(), after = pendingThread(), failed = pendingThread();
  const menu = createDesktopMenu(() => {}, () => {});
  const client = createPiNodeClient({ workspacePath: cwd, agentDir, configureSession: async ({ cwd: path, signal }) => {
    const settingsManager = SettingsManager.create(path, agentDir, { projectTrusted: false });
    const resourceLoader = new DefaultResourceLoader({ cwd: path, agentDir, settingsManager, extensionFactories: [
      pi => { pi.on("session_start", async (_event, ctx) => {
        if (ctx.sessionManager.getSessionId() === before.id) { before.entered(); await before.gate; }
      }); },
      pi => menu.factory(pi, { settingsManager, resourceLoader, signal }),
      pi => { pi.on("session_start", async (_event, ctx) => {
        if (ctx.sessionManager.getSessionId() === after.id) { after.entered(); await after.gate; }
      }); },
      pi => {
        pi.on("session_start", (_event, ctx) => {
          if (ctx.sessionManager.getSessionId() === failed.id) {
            pi.events.emit("pi-desktop:app", { id: "proof", location: "sidebar", html: "<h1>Proof</h1>" });
          }
        });
        // User JavaScript can return malformed resource metadata after startup
        // has already published contributions.
        pi.on("resources_discover", (_event, ctx) => {
          if (ctx.sessionManager.getSessionId() === failed.id) return { skillPaths: [42 as unknown as string] };
        });
      },
    ] });
    await resourceLoader.reload();
    return { settingsManager, resourceLoader };
  } });
  try {
    for (const pending of [before, after]) {
      const { id } = pending;
      menu.select(id);
      let failed!: () => void;
      const cancelled = new Promise<void>(resolve => { failed = resolve; });
      const stop = client.subscribe(id, event => { if (event.type === "error") failed(); });
      try {
        await pending.starting;
        expect(Boolean(menu.resources(id))).toBe(pending === after);
        await client.deleteThread(id);
        // Native abort clears the holder before any desktop delete fallback.
        expect(Boolean(menu.resources(id))).toBe(false);
        pending.release();
        await cancelled;
        expect((await client.listThreads()).some(thread => thread.id === id)).toBe(false);
        expect(Boolean(menu.resources(id))).toBe(false);
        expect(menu.canReload()).toBe(false);
        expect(menu.actions().items).toEqual([]);
      } finally { pending.release(); stop(); }
    }
    const { id } = failed;
    menu.select(id);
    let stop: (() => void) | undefined;
    try {
      const error = await new Promise<string>(resolve => {
        stop = client.subscribe(id, event => {
          if (event.type === "error") resolve(event.error);
        });
      });
      expect(error).toContain("path.startsWith");
      expect(menu.resources(id)).toBeDefined();
      const app = menu.actions().apps[0]!;
      expect(app.id).toBe("proof");
      const { url } = menu.openApp(id, app.version, menu.beginOpenApp(id, app.version));
      expect(menu.appFrames.serve(url).status).toBe(200);
      await client.deleteThread(id);
      // The pinned adapter cannot emit shutdown for this already-failed open.
      // Exercise the same narrow fallback the desktop invokes after deletion.
      menu.remove(id);
      expect(menu.resources(id)).toBeUndefined();
      expect(menu.actions().apps).toEqual([]);
      expect(menu.appFrames.serve(url).status).toBe(404);
    } finally { stop?.(); }
  } finally {
    before.release(); after.release();
    await getPiThreadSupervisor().dispose();
    await rm(root, { recursive: true, force: true });
  }
});
