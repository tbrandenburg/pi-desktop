import { MCP_APP_DENIED, type McpAppFrameInfo } from "../shared/mcp-apps.js";

const PROTOCOL = "2026-01-26";
// Guests only ever see these fixed failures; IPC, server and main error text is dropped.
const failure = (error: unknown) => String(error instanceof Error ? error.message : error).includes(MCP_APP_DENIED)
  ? { code: -32001, message: "Tool not available" } : { code: -32000, message: "Request failed" };
const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

export interface GuestHostOptions {
  info: McpAppFrameInfo;
  theme: "light" | "dark";
  post(message: unknown): void;
  callTool(name: string, args?: Record<string, unknown>): Promise<Record<string, unknown>>;
  resize(height: number): void;
}

/** Minimal MCP Apps (SEP-1865) host: only initialize, tool calls, ping and sizing. Everything else is refused. */
export function createGuestHost(options: GuestHostOptions) {
  let initialized = false;
  return async (data: unknown) => {
    const message = record(data);
    if (message?.jsonrpc !== "2.0" || typeof message.method !== "string") return;
    const id = message.id;
    const hasId = typeof id === "string" || typeof id === "number";
    const reply = (result: unknown) => { if (hasId) options.post({ jsonrpc: "2.0", id, result }); };
    const fail = (code: number, text: string) => { if (hasId) options.post({ jsonrpc: "2.0", id, error: { code, message: text } }); };
    const params = record(message.params);
    switch (message.method) {
      case "ui/initialize":
        return reply({
          protocolVersion: PROTOCOL, hostCapabilities: { serverTools: {} },
          hostInfo: { name: "pi-desktop", version: "experimental" },
          hostContext: { theme: options.theme, displayMode: "inline", availableDisplayModes: ["inline"], platform: "desktop" },
        });
      case "ui/notifications/initialized":
        if (initialized) return;
        initialized = true;
        options.post({ jsonrpc: "2.0", method: "ui/notifications/tool-input", params: { arguments: options.info.input } });
        options.post({ jsonrpc: "2.0", method: "ui/notifications/tool-result", params: options.info.result });
        return;
      case "ping":
        return reply({});
      case "tools/call": {
        const name = params?.name;
        if (typeof name !== "string" || name === "") return fail(-32602, "Invalid tool name");
        try { return reply(await options.callTool(name, record(params?.arguments))); }
        catch (error) { const { code, message: text } = failure(error); return fail(code, text); }
      }
      case "ui/notifications/size-changed": {
        const height = params?.height;
        if (typeof height === "number" && Number.isFinite(height)) options.resize(Math.min(Math.max(height, 40), 800));
        return;
      }
      default:
        return fail(-32601, "Method not found");
    }
  };
}
