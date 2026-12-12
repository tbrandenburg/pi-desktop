import "./app-bridge-config";
import { JSONRPCMessageSchema } from "@modelcontextprotocol/core";
import type { AppBridge } from "@modelcontextprotocol/ext-apps/app-bridge";

export type FrameTransport = Parameters<AppBridge["connect"]>[0];

// Unlike the stock PostMessageTransport, require our opaque origin and never
// log guest payloads. The SDK owns JSON-RPC validation and dispatch.
export function createFrameTransport(target: Window, host: Window = window): FrameTransport {
  let active = false;
  const listen = (event: MessageEvent) => {
    if (!active || event.source !== target || event.origin !== "null") return;
    try {
      if (JSON.stringify(event.data).length > 64 * 1024) return;
      const parsed = JSONRPCMessageSchema.safeParse(event.data);
      if (parsed.success) transport.onmessage?.(parsed.data);
    } catch { /* Ignore malformed or non-serializable messages. */ }
  };
  const transport: FrameTransport = {
    async start() { active = true; host.addEventListener("message", listen); },
    async send(message) {
      if (!active) return;
      // Do not forward SDK validation details or internal errors to a guest.
      if ("error" in message) {
        const { code, message: detail } = message.error;
        const safe = detail === "Tool not available" || detail === "Invalid arguments" ||
          detail === "Method not found" ? detail : "Request failed";
        target.postMessage({ ...message, error: { code, message: safe } }, "*");
      } else target.postMessage(message, "*");
    },
    async close() {
      if (!active) return;
      active = false;
      host.removeEventListener("message", listen);
      transport.onclose?.();
    },
  };
  return transport;
}
