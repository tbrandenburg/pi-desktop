import { lazy, Suspense, useEffect, useState, type PropsWithChildren } from "react";
import { useAuiState, type ToolCallMessagePartComponent } from "@assistant-ui/react";
import { ToolGroupContent, ToolGroupRoot, ToolGroupTrigger } from "@/components/assistant-ui/elements/tool-group.aui";
import type { ThreadGroupPart } from "@/components/assistant-ui/elements/thread.aui";
import { ToolFallback } from "@/components/assistant-ui/elements/tool-fallback.aui";
import type { McpAppFrameInfo, McpAppsBridge } from "../shared/mcp-apps.js";
// The graphical renderer (AppBridge) loads only once an app is actually offered.
const McpAppFrame = lazy(() => import("./mcp-app-frame"));

// contextBridge hands out a fresh proxy per property read; keep one stable reference for effect dependencies.
const bridge = window.pi.mcpApps;
type Loaded = { info: McpAppFrameInfo } | { error: string };

function AppFrame({ bridge, threadId, toolCallId }: { bridge: McpAppsBridge; threadId: string; toolCallId: string }) {
  const [loaded, setLoaded] = useState<Loaded>();
  useEffect(() => {
    let active = true;
    const held: { url?: string } = {};
    setLoaded(undefined);
    void (async () => {
      const app = await bridge.describe(threadId, toolCallId);
      if (!app || !active) return;
      const info = await bridge.loadResource(threadId, toolCallId, app.resourceUri);
      if (!active) return void bridge.release(threadId, info.url).catch(console.error);
      held.url = info.url;
      setLoaded({ info });
    })().catch(error => { if (active) setLoaded({ error: String(error) }); });
    return () => {
      active = false;
      if (held.url) void bridge.release(threadId, held.url).catch(console.error);
    };
  }, [bridge, threadId, toolCallId]);
  if (!loaded) return null;
  if ("error" in loaded) return <p role="note" data-slot="mcp-app-error" className="px-2 text-xs text-muted-foreground">MCP app unavailable; showing the tool result instead.</p>;
  return <Suspense fallback={null}>
    <McpAppFrame info={loaded.info} call={(name, args) => bridge.callTool(threadId, toolCallId, loaded.info.url, name, args)}
      onFail={() => { void bridge.release(threadId, loaded.info.url).catch(console.error); setLoaded({ error: "unavailable" }); }} />
  </Suspense>;
}

// Stock tool card is always kept; an app renders above it only when the experimental host offers one.
export const McpAppToolFallback: ToolCallMessagePartComponent = (props) => {
  const threadId = useAuiState(s => s.threadListItem.externalId ?? s.threadListItem.remoteId);
  return <>
    {bridge && threadId && props.result !== undefined && <AppFrame bridge={bridge} threadId={threadId} toolCallId={props.toolCallId} />}
    <ToolFallback {...props} />
  </>;
};

// The stock group unmounts collapsed children, which would hide an inline app; keep groups open in experimental mode.
export function McpAppToolGroup({ group, children }: PropsWithChildren<{ group: ThreadGroupPart }>) {
  return <ToolGroupRoot variant="ghost" open>
    <ToolGroupTrigger count={group.indices.length} active={group.status.type === "running"} />
    <ToolGroupContent>{children}</ToolGroupContent>
  </ToolGroupRoot>;
}
