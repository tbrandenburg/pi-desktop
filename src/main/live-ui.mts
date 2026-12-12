import type { ExtensionFactory, ToolDefinition } from "@earendil-works/pi-coding-agent";
import { z } from "zod";
import { actionLocations } from "../shared/desktop-actions.js";

// Pi accepts JSON Schema at runtime. Keep Zod as the sole validation dependency.
const parameters = z.object({
  operation: z.enum(["list", "widget", "status", "prompt", "reset"]),
  id: z.string().max(120).optional(),
  title: z.string().max(120).optional(),
  location: z.enum(actionLocations).optional(),
  lines: z.array(z.string().max(240)).max(12).nullable().optional(),
  collapsible: z.boolean().optional(),
  label: z.string().max(120).optional(),
  text: z.string().max(8000).nullable().optional(),
}).strict();

export function createLiveUiExtension(run: (threadId: string, input: unknown) => string): ExtensionFactory {
  return pi => {
    pi.registerTool({
      name: "live_ui",
      label: "Live UI",
      description: "Create, update or remove native UI contributions when useful to the current task, including proactively during work. Respect user preferences, keep contributions relevant and concise, and reuse or remove existing items rather than cluttering the UI. list/reset take only operation. widget: id, lines (null removes), optional title, location (sidebar, right-sidebar, header, footer, composer), collapsible. status: id, text (null removes). prompt: id, label and text (null removes, omit label). Updates replace the entire contribution. Only agent-created items are accessible; nothing persists. Widgets/status are snapshots, not automatic monitors. Prompt templates insert an unsent draft. Do not display secrets, claim unverified status, or mimic security prompts.",
      parameters: z.toJSONSchema(parameters, { io: "input" }) as unknown as ToolDefinition["parameters"],
      executionMode: "sequential",
      async execute(_callId, input, signal, _onUpdate, ctx) {
        signal?.throwIfAborted();
        const text = run(ctx.sessionManager.getSessionId(), parameters.parse(input));
        return { content: [{ type: "text", text }], details: {} };
      },
    });
  };
}
