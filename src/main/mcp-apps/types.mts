export const UI_EXTENSION = "io.modelcontextprotocol/ui";
export const APP_MIME = "text/html;profile=mcp-app";

export interface ToolMeta { resourceUri?: string; visibility: readonly string[] }
/** The already-authorized MCP connection of one server, as seen by the experimental host. */
export interface AppsLink {
  tools: Map<string, ToolMeta>;
  request(method: string, params: Record<string, unknown>): Promise<unknown>;
}
