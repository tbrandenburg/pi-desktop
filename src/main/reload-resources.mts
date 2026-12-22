import type { ExtensionFactory, ExtensionContext, ToolDefinition } from "@earendil-works/pi-coding-agent";
import { z } from "zod";

const parameters = z.object({}).strict();
type RequestReload = (threadId: string, current: () => boolean, resume: boolean) => Promise<void>;

// Native Pi tools request a reload; the host performs it only after settlement.
// A custom continuation cannot request another reload until a new user prompt.
export function createReloadResourcesExtension(request: RequestReload, signal?: AbortSignal): ExtensionFactory {
  return pi => {
    let allowed = false;
    let requested = false;
    let generation = 0;
    let scheduled = false;
    const invalidate = () => { generation++; requested = false; scheduled = false; };
    const schedule = (ctx: ExtensionContext, resume: boolean) => {
      const token = ++generation;
      const threadId = ctx.sessionManager.getSessionId();
      scheduled = true;
      const current = () => !signal?.aborted && token === generation && ctx.isIdle() && !ctx.hasPendingMessages();
      setImmediate(() => {
        if (current()) void request(threadId, current, resume).catch(() => console.warn("Resource reload request failed"));
      });
    };
    pi.on("before_agent_start", event => {
      invalidate();
      allowed = event.messageType === "user";
    });
    pi.on("agent_start", () => { if (scheduled) invalidate(); });
    pi.on("session_shutdown", invalidate);
    pi.on("agent_before_settle", event => { if (event.outcome !== "completed") requested = false; });
    pi.on("agent_settled", (event, ctx) => {
      if (requested && !event.aborted) schedule(ctx, true);
      requested = false;
    });
    pi.registerTool({
      name: "reload_resources", label: "Reload resources",
      description: "Request a native extension, skill and prompt reload after this run settles. Use when the user's task requires activating resource changes. The refreshed session reports the outcome; finish this run after requesting reload. One request per user prompt.",
      parameters: z.toJSONSchema(parameters, { io: "input" }) as unknown as ToolDefinition["parameters"],
      executionMode: "sequential",
      async execute(_id, input, signal) {
        parameters.parse(input);
        signal?.throwIfAborted();
        if (!allowed) throw new Error("Resource reload requires a new user prompt");
        allowed = false;
        requested = true;
        return { content: [{ type: "text", text: "Resource reload requested. It will run after this response settles." }], details: {} };
      },
    });
    // Preserve native CLI-style recovery when no working model is available.
    pi.registerCommand("reload", {
      description: "Reload thread resources without invoking a model",
      handler: async (_args, ctx) => {
        if (!ctx.isIdle() || ctx.hasPendingMessages()) {
          pi.events.emit("pi-desktop:notify", { type: "warning", message: "Thread is not idle. Wait for the current operation to finish." });
          return;
        }
        schedule(ctx, false);
      },
    });
  };
}
