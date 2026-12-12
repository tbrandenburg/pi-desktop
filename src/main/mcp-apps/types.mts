export const UI_EXTENSION = "io.modelcontextprotocol/ui";
export const APP_MIME = "text/html;profile=mcp-app";

/** `explicitApp`: visibility lists `app` itself; the spec default (absent visibility) does not make a tool guest-callable. */
export interface ToolMeta { resourceUri?: string; visibility: readonly string[]; explicitApp: boolean }
/** The already-authorized MCP connection of one server, as seen by the experimental host. */
export interface AppsLink {
  tools: Map<string, ToolMeta>;
  /** Pi's own exposure setting for the tool (`hidden`) or a disabled server: app calls fail closed. */
  hidden(tool: string): boolean;
  request(method: string, params: Record<string, unknown>): Promise<unknown>;
}

/** Fixed guest-facing failures; server and main error text never reaches the guest. */
export class AppError extends Error {}
export { MCP_APP_DENIED as DENIED } from "../../shared/mcp-apps.js";
export const FAILED = "Request failed";
