import { CallToolResultSchema } from "@modelcontextprotocol/core";
import type { McpAppFrameInfo } from "../shared/mcp-apps.js";
import { GuestFrame } from "./guest-frame";

const ARGUMENT_LIMIT = 100_000;

/** Inline conversation app: the shared guest frame plus the tool input/result this call produced. */
export default function McpAppFrame({ info, call, onFail }: {
  info: McpAppFrameInfo;
  call(name: string, args: Record<string, unknown>): Promise<Record<string, unknown>>;
  onFail(): void;
}) {
  return <GuestFrame url={info.url} title="MCP app" slot="mcp-app-frame" className="my-1 w-full rounded-md border"
    initialHeight={120} hasTools maxArgs={ARGUMENT_LIMIT} concurrent={8}
    callTool={(name, args) => call(name, JSON.parse(args) as Record<string, unknown>)}
    onInitialized={bridge => {
      void bridge.sendToolInput({ arguments: info.input })
        .then(() => bridge.sendToolResult(CallToolResultSchema.parse(info.result)))
        .catch(onFail);
    }}
    onFail={onFail} />;
}
