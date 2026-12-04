import type { PiClient } from "@assistant-ui/react-pi";
import { z } from "zod";
import { withCommandNotice } from "./unsupported-commands.mjs";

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
  const guard = async <T,>(threadId: string, operation: () => Promise<T>) => {
    await owned(threadId);
    return operation();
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
      if (parsed?.threadId) await owned(parsed.threadId);
      return pi.getAvailableModels(parsed?.threadId ? { threadId: parsed.threadId } : undefined);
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
  return { handlers, owned, cancelAll: async () => {
    const ids = new Set([...created, ...(await list(true)).map(t => t.id)]);
    await Promise.allSettled([...ids].map(threadId => pi.cancelRun(threadId)));
  } };
}
