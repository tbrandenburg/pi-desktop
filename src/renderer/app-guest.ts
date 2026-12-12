// View-to-host subset of MCP Apps (SEP-1865), adapted from #358.
import { APP_DENIED } from "../shared/native-apps.js";
const PROTOCOL = "2026-01-26";
const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

export function createGuestHost(options: {
  theme: "light" | "dark";
  hasTools: boolean;
  post(message: unknown): void;
  callTool(name: string, args: string): Promise<Record<string, unknown>>;
  resize(height: number): void;
}) {
  let negotiating = false;
  let initialized = false;
  let busy = false;
  return async (data: unknown) => {
    const message = record(data);
    if (message?.jsonrpc !== "2.0" || typeof message.method !== "string") return;
    const id = message.id;
    const hasId = (typeof id === "string" && id.length <= 256) || (typeof id === "number" && Number.isFinite(id));
    const reply = (result: unknown) => { if (hasId) options.post({ jsonrpc: "2.0", id, result }); };
    const fail = (code: number, text: string) => { if (hasId) options.post({ jsonrpc: "2.0", id, error: { code, message: text } }); };
    const params = record(message.params);
    switch (message.method) {
      case "ui/initialize":
        if (!hasId || negotiating) return fail(-32600, "Invalid request");
        negotiating = true;
        return reply({ protocolVersion: PROTOCOL, hostCapabilities: options.hasTools ? { serverTools: {} } : {},
          hostInfo: { name: "pi-desktop", version: "1" },
          hostContext: { theme: options.theme, displayMode: "inline", availableDisplayModes: ["inline"], platform: "desktop" } });
      case "ui/notifications/initialized":
        if (negotiating && !hasId) initialized = true;
        return;
      case "ping": return reply({});
      case "tools/call": {
        if (!initialized || !hasId || !options.hasTools || busy) return fail(-32001, APP_DENIED);
        const name = params?.name;
        const args = params?.arguments ?? {};
        if (typeof name !== "string" || !name || name.length > 128 || !record(args)) return fail(-32602, "Invalid arguments");
        busy = true;
        try {
          const encoded = JSON.stringify(args);
          if (!encoded || encoded.length > 16384) return fail(-32602, "Invalid arguments");
          return reply(await options.callTool(name, encoded));
        } catch (error) {
          const denied = String(error).includes(APP_DENIED);
          return fail(denied ? -32001 : -32000, denied ? APP_DENIED : "Request failed");
        } finally { busy = false; }
      }
      case "ui/notifications/size-changed": {
        const height = params?.height;
        if (initialized && typeof height === "number" && Number.isFinite(height)) options.resize(Math.min(Math.max(height, 40), 800));
        return;
      }
      default: return fail(-32601, "Method not found");
    }
  };
}
