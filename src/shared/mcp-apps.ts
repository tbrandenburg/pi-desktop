/** Narrow renderer bridge for the experimental MCP Apps host. Absent unless the flag is set. */
export interface McpAppDescriptor { resourceUri: string }

export interface McpAppFrameInfo {
  /** Opaque-origin document URL served by the main process for this one frame. */
  url: string;
  input: Record<string, unknown>;
  result: Record<string, unknown>;
}

export interface McpAppsBridge {
  describe(threadId: string, toolCallId: string): Promise<McpAppDescriptor | undefined>;
  loadResource(threadId: string, toolCallId: string, uri: string): Promise<McpAppFrameInfo>;
  callTool(threadId: string, toolCallId: string, name: string, args?: Record<string, unknown>): Promise<Record<string, unknown>>;
  release(threadId: string, url: string): Promise<void>;
}

export const MCP_APPS_ARGUMENT = "--pi-desktop-experimental-mcp-apps";
export const MCP_APPS_FLAG = "PI_DESKTOP_EXPERIMENTAL_MCP_APPS";
export const MCP_APPS_SCHEME = "pi-mcp-app";
export const MCP_APP_DENIED = "Tool is not available to apps of this server";
