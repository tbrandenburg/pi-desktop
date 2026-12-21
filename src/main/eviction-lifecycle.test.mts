import { expect, it } from "vitest";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DefaultResourceLoader, SessionManager, SettingsManager } from "@earendil-works/pi-coding-agent";
import { createPiNodeClient, getPiThreadSupervisor } from "@assistant-ui/react-pi/node";

// Acceptance contract for explicit reload: the existing extension lifecycle
// must end before a new instance starts. No private APIs or mock session.
it("emits native extension shutdown before reopening an evicted persisted thread", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-eviction-lifecycle-"));
  const cwd = join(root, "workspace");
  const agentDir = join(root, "agent");
  await Promise.all([cwd, agentDir].map(path => mkdir(path, { recursive: true })));
  const sessionDir = join(agentDir, "sessions", "--" + cwd.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-") + "--");
  const saved = SessionManager.create(cwd, sessionDir);
  saved.appendMessage({ role: "user", content: "Lifecycle fixture", timestamp: Date.now() });
  saved.appendSessionInfo("Lifecycle fixture");
  const id = saved.getSessionId();
  const events: string[] = [];
  const client = createPiNodeClient({
    workspacePath: cwd, agentDir,
    configureSession: async ({ cwd: path }) => {
      const settingsManager = SettingsManager.create(path, agentDir, { projectTrusted: false });
      const resourceLoader = new DefaultResourceLoader({
        cwd: path, agentDir, settingsManager,
        extensionFactories: [pi => {
          pi.registerCommand("lifecycle-check", { handler: async () => {} });
          pi.on("session_start", () => { events.push("start"); });
          pi.on("session_shutdown", async () => {
            await new Promise<void>(resolve => setImmediate(resolve));
            events.push("shutdown");
          });
        }],
      });
      await resourceLoader.reload();
      return { settingsManager, resourceLoader };
    },
  });
  try {
    await client.setThinkingLevel(id, "off");
    expect(events).toEqual(["start"]);
    await getPiThreadSupervisor().evictThread(id);
    const afterEviction = [...events];
    await client.setThinkingLevel(id, "off");
    console.log("EVICTION_NATIVE_LIFECYCLE", JSON.stringify(events));
    expect((await client.getThread(id)).messages.some(message =>
      message.role === "user" && JSON.stringify(message.content).includes("Lifecycle fixture"))).toBe(true);
    expect(events).toEqual(["start", "shutdown", "start"]);
    expect(afterEviction).toEqual(["start", "shutdown"]);
  } finally {
    await getPiThreadSupervisor().dispose();
    await rm(root, { recursive: true, force: true });
  }
});
