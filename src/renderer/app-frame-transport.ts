import "./app-bridge-config";
import { JSONRPCMessageSchema } from "@modelcontextprotocol/core";
import type { AppBridge } from "@modelcontextprotocol/ext-apps/app-bridge";

/** Default cap for one guest message; handlers with a larger argument cap need room for the JSON-RPC envelope. */
export const transportLimit = (maxArgs = 16384) => Math.max(64 * 1024, maxArgs + 1024);

export type FrameTransport = Parameters<AppBridge["connect"]>[0];

// Unlike the stock PostMessageTransport, require our opaque origin and never
// log guest payloads. The SDK owns JSON-RPC validation and dispatch.
export function createFrameTransport(target: Window, host: Window = window, limit = transportLimit()): FrameTransport {
  let active = false;
  const listen = (event: MessageEvent) => {
    if (!active || event.source !== target || event.origin !== "null") return;
    try {
      if (JSON.stringify(event.data).length > limit) {
        // Fail fast: a request gets a generic error instead of waiting forever.
        const id = (event.data as { id?: unknown }).id;
        if (typeof id === "string" || typeof id === "number")
          target.postMessage({ jsonrpc: "2.0", id, error: { code: -32602, message: "Invalid arguments" } }, "*");
        return;
      }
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
