import type { PiClient } from "@assistant-ui/react-pi";
import { z } from "zod";
import { AsyncLocalStorage } from "node:async_hooks";
import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";

// Pi 1.10 does not export its TUI-only command list through the SDK.
// Keep this fallback aligned with the pinned SDK's docs/slash-commands.md.
const unsupported = new Set([
  "settings", "model", "thinking", "scoped-models", "login", "logout", "llama",
  "new", "resume", "name", "session", "tree", "fork", "clone", "compact", "import",
  "copy", "export", "share", "bug", "trust", "mcp", "hotkeys", "changelog",
  "reload", "quit", "exit",
]);

// Pi consumes input before model invocation, but the adapter optimistically
// starts a run. Return the notice at the IPC boundary as a local rejection.
// Async-local state associates it with the originating send, including queues.
const inputNotice = new AsyncLocalStorage<{ message?: string; menuCommand?: string }>();

async function withCommandNotice<T>(operation: () => Promise<T>, menuCommand?: string): Promise<T> {
  const notice: { message?: string; menuCommand?: string } = { menuCommand };
  const result = await inputNotice.run(notice, operation);
  if (notice.message) throw new Error(notice.message);
  return result;
}

export const guardUnsupportedCommands: ExtensionFactory = (pi) => {
  pi.on("input", (event) => {
    const notice = inputNotice.getStore();
    if (!notice || event.source === "extension") return;
    // A native menu click must never fall back to a model prompt.
    if (notice.menuCommand) {
      notice.message = "Extension command is no longer available.";
      return { action: "handled" };
    }
    const command = /^\/([a-z][a-z-]*)(?:[ \t]+[^\r\n]*)?$/.exec(event.text.trimEnd())?.[1];
    if (!command || !unsupported.has(command)) return;
    // Pi dispatches extension commands before input hooks and expands prompt
    // templates afterwards. Let the native session's commands take precedence.
    if (pi.getCommands().some(item => item.name === command)) return;
    notice.message = command === "reload" ? "Use File → Reload Thread Resources to reload agent resources."
      : command === "quit" || command === "exit" ? "Close pi-desktop to exit."
      : "/" + command + " is not supported in pi-desktop.";
    return { action: "handled" };
  });
};

// Authorize every thread ID at the host; Pi's supervisor is process-global.
export function createWorkspaceHandlers(pi: PiClient, workspace: string) {
  const id = z.string().min(1);
  const scope = z.object({ workspacePath: z.string().optional() });
  const send = z.object({
    content: z.string(),
    streamingBehavior: z.enum(["followUp", "steer"]).optional(),
  }).strict();
  const response = z.union([
    z.object({ requestId: id, confirmed: z.boolean() }).strict(),
    z.object({ requestId: id, value: z.string() }).strict(),
    z.object({ requestId: id, dismissed: z.literal(true) }).strict(),
  ]);
  const checkWorkspace = (requested?: string) => {
    if (requested !== undefined && requested !== workspace) {
      throw new Error("Workspace not selected by the host");
    }
  };
  // The upstream singleton deliberately resolves thread IDs across workspaces.
  // Never authorize a thread from a renderer-provided ID alone. The extra
  // snapshot check also handles colliding workspace-directory encodings.
  const created = new Set<string>();
  const list = async (includeArchived = false) =>
    (await pi.listThreads({ workspacePath: workspace, includeArchived }))
      .filter((thread) => thread.workspacePath === workspace);
  const owned = async (raw: unknown) => {
    const threadId = id.parse(raw);
    if (!created.has(threadId) && !(await list(true)).some((t) => t.id === threadId)) {
      throw new Error("Thread not in selected workspace");
    }
    const snapshot = await pi.getThread(threadId);
    if (snapshot.metadata.workspacePath !== workspace) {
      throw new Error("Thread not in selected workspace");
    }
    return snapshot;
  };
  // A reload cannot race a host operation that has started authorization but
  // has not yet reached the supervisor's own idle/operation guards.
  const active = new Map<string, number>();
  const reloading = new Set<string>();
  const guard = async <T,>(raw: unknown, operation: (snapshot: Awaited<ReturnType<typeof owned>>) => Promise<T>) => {
    const threadId = id.parse(raw);
    if (reloading.has(threadId)) throw new Error("Thread resources are reloading");
    active.set(threadId, (active.get(threadId) ?? 0) + 1);
    try { return await operation(await owned(threadId)); }
    finally {
      const remaining = active.get(threadId)! - 1;
      if (remaining) active.set(threadId, remaining); else active.delete(threadId);
    }
  };
  const reload = async (raw: unknown, operation: (snapshot: Awaited<ReturnType<typeof owned>>) => Promise<void>) => {
    const threadId = id.parse(raw);
    if (active.has(threadId) || reloading.has(threadId)) throw new Error("Thread is in use");
    reloading.add(threadId);
    try {
      const snapshot = await owned(threadId);
      if (snapshot.metadata.archived || snapshot.metadata.status === "running") throw new Error("Thread is not idle");
      await operation(snapshot);
    } finally { reloading.delete(threadId); }
  };

  const handlers: Omit<PiClient, "subscribe"> = {
    listThreads: async (input) => {
      const parsed = scope.extend({ includeArchived: z.boolean().optional() }).strict().optional().parse(input);
      checkWorkspace(parsed?.workspacePath);
      return list(parsed?.includeArchived);
    },
    createThread: async (input) => {
      const parsed = scope.extend({ title: z.string().optional(), initialMessage: send.optional() }).strict().optional().parse(input);
      checkWorkspace(parsed?.workspacePath);
      const snapshot = await withCommandNotice(() => pi.createThread({ ...parsed, workspacePath: workspace }));
      if (snapshot.metadata.workspacePath !== workspace) throw new Error("Unexpected session workspace");
      created.add(snapshot.metadata.id);
      return snapshot;
    },
    getThread: owned,
    sendMessage: (threadId, input) => guard(threadId, () => withCommandNotice(() => pi.sendMessage(threadId, send.parse(input)))),
    cancelRun: (threadId) => guard(threadId, () => pi.cancelRun(threadId)),
    clearQueue: (threadId) => guard(threadId, () => pi.clearQueue(threadId)),
    getAvailableModels: async (input) => {
      const parsed = scope.extend({ threadId: id.optional() }).strict().optional().parse(input);
      checkWorkspace(parsed?.workspacePath);
      return parsed?.threadId
        ? guard(parsed.threadId, () => pi.getAvailableModels({ threadId: parsed.threadId }))
        : pi.getAvailableModels();
    },
    setModel: (threadId, input) => guard(threadId, () =>
      pi.setModel(threadId, z.object({ provider: id, modelId: id }).strict().parse(input))),
    setThinkingLevel: (threadId, level) => guard(threadId, () =>
      pi.setThinkingLevel(threadId, z.enum(["off", "minimal", "low", "medium", "high", "xhigh"]).parse(level))),
    renameThread: (threadId, title) => guard(threadId, () => pi.renameThread(threadId, z.string().parse(title))),
    archiveThread: (threadId) => guard(threadId, () => pi.archiveThread(threadId)),
    unarchiveThread: (threadId) => guard(threadId, () => pi.unarchiveThread(threadId)),
    deleteThread: async (threadId) => {
      await guard(threadId, () => pi.deleteThread(threadId));
      created.delete(threadId);
    },
    respondToHostUiRequest: (threadId, answer) => guard(threadId, () =>
      pi.respondToHostUiRequest(threadId, response.parse(answer))),
  };
  const executeMenuCommand = (threadId: string, command: string, available: () => boolean) =>
    guard(threadId, async ({ metadata }) => {
      if (metadata.archived || metadata.status === "running" || !available()) return;
      await withCommandNotice(() => pi.sendMessage(threadId, { content: "/" + command }), command);
    });
  return { handlers, guard, reload, executeMenuCommand, cancelAll: async () => {
    const ids = new Set([...created, ...(await list(true)).map(t => t.id)]);
    await Promise.allSettled([...ids].map(threadId => pi.cancelRun(threadId)));
  } };
}
