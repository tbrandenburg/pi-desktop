import { useEffect, useRef, useState, type PropsWithChildren } from "react";
import { useAuiState, type ToolCallMessagePartComponent } from "@assistant-ui/react";
import { ToolGroupContent, ToolGroupRoot, ToolGroupTrigger } from "@/components/assistant-ui/elements/tool-group.aui";
import type { ThreadGroupPart } from "@/components/assistant-ui/elements/thread.aui";
import { ToolFallback } from "@/components/assistant-ui/elements/tool-fallback.aui";
import type { McpAppFrameInfo, McpAppsBridge } from "../shared/mcp-apps.js";
import { createGuestHost } from "./mcp-apps-guest";

// contextBridge hands out a fresh proxy per property read; keep one stable reference for effect dependencies.
const bridge = window.pi.mcpApps;
type Loaded = { info: McpAppFrameInfo } | { error: string };

function AppFrame({ bridge, threadId, toolCallId }: { bridge: McpAppsBridge; threadId: string; toolCallId: string }) {
  const [loaded, setLoaded] = useState<Loaded>();
  const [height, setHeight] = useState(120);
  const frame = useRef<HTMLIFrameElement>(null);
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
  const info = loaded && "info" in loaded ? loaded.info : undefined;
  useEffect(() => {
    if (!info) return;
    const handle = createGuestHost({
      info, theme: document.documentElement.classList.contains("dark") ? "dark" : "light",
      post: message => frame.current?.contentWindow?.postMessage(message, "*"),
      callTool: (name, args) => bridge.callTool(threadId, toolCallId, name, args),
      resize: setHeight,
    });
    const listen = (event: MessageEvent) => {
      if (event.source !== null && event.source === frame.current?.contentWindow) void handle(event.data);
    };
    window.addEventListener("message", listen);
    return () => window.removeEventListener("message", listen);
  }, [bridge, info, threadId, toolCallId]);
  if (!loaded) return null;
  if ("error" in loaded) return <p role="note" data-slot="mcp-app-error" className="px-2 text-xs text-muted-foreground">MCP app unavailable; showing the tool result instead.</p>;
  return <iframe ref={frame} data-slot="mcp-app-frame" title="MCP app" src={loaded.info.url} sandbox="allow-scripts"
    referrerPolicy="no-referrer" className="my-1 w-full rounded-md border" style={{ height }} />;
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
