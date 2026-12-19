import type { ExtensionFactory, McpTransportFactory } from "@earendil-works/pi-coding-agent";
import type { IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import { MCP_APPS_FLAG, MCP_APP_CALLS_DISABLED, MCP_APP_CALLS_FLAG, MCP_APP_DENIED } from "../../shared/mcp-apps.js";
import { AppError, FAILED } from "./types.mjs";
import { createFrames } from "../app-frames.mjs";
import { createAppsSession, type AppsSession } from "./session.mjs";
import { createAppsTransportFactory, loadDefaultTransport } from "./transport.mjs";

export const mcpAppsEnabled = (env: NodeJS.ProcessEnv = process.env) => env[MCP_APPS_FLAG] === "1";

/** Second opt-in: guest-initiated tool calls bypass Pi's tool_call hooks, so they stay off unless explicitly enabled. */
export const mcpAppToolCallsEnabled = (env: NodeJS.ProcessEnv = process.env) => mcpAppsEnabled(env) && env[MCP_APP_CALLS_FLAG] === "1";

interface IpcLike { handle(channel: string, listener: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown): void }
interface Deps { ipc: IpcLike; assertSender(event: IpcMainInvokeEvent): void; owned(threadId: unknown): Promise<unknown> }

/** Experimental, flag-gated MCP Apps host state. Never constructed when the flag is off. */
export function createAppsHost(options: { appToolCalls?: boolean } = {}) {
  type Lease = { toolCallId: string; session: AppsSession };
  const frames = createFrames<Lease>();
  const sessions = new Map<string, AppsSession>();
  // A late shutdown of a replaced same-id session must not clear its live successor.
  const drop = (threadId: string, closing?: AppsSession) => {
    closing?.dispose();
    const current = sessions.get(threadId);
    if (closing && current !== closing) return;
    current?.dispose();
    sessions.delete(threadId);
    frames.dropThread(threadId);
  };
  return {
    frames,
    sessions,
    drop,
    /** Renderer reload or crash: only renderer-facing frames go; live Pi sessions keep their links and visibility rules. */
    clearFrames: () => frames.clear(),
    /** App quit or window destruction: release everything, including every session's links and calls. */
    shutdown() {
      for (const threadId of [...sessions.keys()]) drop(threadId);
      frames.clear();
    },
    /** Per-Pi-session wiring: the capability-advertising transport and the hook that binds results to tool calls. */
    async session(): Promise<{ createTransport: McpTransportFactory; extension: ExtensionFactory }> {
      const session = createAppsSession();
      const createTransport = createAppsTransportFactory(await loadDefaultTransport(), session);
      let closed = false;
      const extension: ExtensionFactory = (pi) => {
        pi.on("tool_result", (event, ctx) => {
          // A late event of a shut-down session must not re-register it, least of all over a live successor.
          if (closed) return;
          sessions.set(ctx.sessionManager.getSessionId(), session);
          session.onToolResult(event);
        });
        pi.on("agent_end", () => session.clearPending());
        pi.on("session_shutdown", (_event, ctx) => { closed = true; drop(ctx.sessionManager.getSessionId(), session); });
      };
      return { createTransport, extension };
    },
    register({ ipc, assertSender, owned }: Deps) {
      const id = z.string().min(1).max(256);
      const base = z.object({ threadId: id, toolCallId: id }).strict();
      const session = (threadId: string) => {
        const found = sessions.get(threadId);
        if (!found) throw new Error("No MCP app for this thread");
        return found;
      };
      // Sender, schema and workspace ownership are checked before any handler body runs.
      const handle = <T extends z.ZodType<{ threadId: string }>>(name: string, schema: T, run: (input: z.infer<T>) => unknown) =>
        ipc.handle("pi:mcpApps:" + name, async (event, raw) => {
          assertSender(event);
          const input = schema.parse(raw);
          await owned(input.threadId);
          return run(input);
        });
      handle("describe", base, input => sessions.get(input.threadId)?.describe(input.toolCallId));
      handle("loadResource", base.extend({ uri: z.string().startsWith("ui://").max(2048) }).strict(), async input => {
        const live = session(input.threadId), generation = frames.generation();
        const app = await live.readApp(input.toolCallId, input.uri);
        // A reload, or a drop of this thread, during the read must not leave a frame nobody can release.
        if (generation !== frames.generation() || sessions.get(input.threadId) !== live) throw new AppError(FAILED);
        return { url: frames.add(input.threadId, app.html, { toolCallId: input.toolCallId, session: live }), input: app.input, result: app.result };
      });
      // The exact lease (thread, tool call, live session, still mounted) must hold before and after the call.
      handle("callTool", base.extend({ url: z.string().max(256), name: id, arguments: z.record(z.string(), z.unknown()).refine(args => JSON.stringify(args).length <= 100_000, "Arguments too large").optional() }).strict(),
        async input => {
          if (!options.appToolCalls) throw new AppError(MCP_APP_CALLS_DISABLED);
          const live = session(input.threadId);
          const lease = frames.lookup(input.url);
          const current = () => lease && frames.lookup(input.url) === lease && lease.threadId === input.threadId &&
            lease.owner?.toolCallId === input.toolCallId && lease.owner.session === live && sessions.get(input.threadId) === live;
          if (!current()) throw new AppError(MCP_APP_DENIED);
          const result = await live.callTool(input.toolCallId, input.name, input.arguments).catch((error: unknown) => {
            throw current() ? error : new AppError(MCP_APP_DENIED);
          });
          if (!current()) throw new AppError(MCP_APP_DENIED);
          return result;
        });
      handle("release", z.object({ threadId: id, url: z.string().max(256) }).strict(),
        input => frames.release(input.threadId, input.url));
    },
  };
}
