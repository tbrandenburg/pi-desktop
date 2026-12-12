import { APP_MIME, type AppsLink, type ToolMeta } from "./types.mjs";

export interface ToolCallRecord { server: string; tool: string; uri: string; input: Record<string, unknown>; result: Record<string, unknown> }
interface Pending { server: string; tool: string; args: string; result: Record<string, unknown> }

// Key-order independent so Pi's parsed arguments match the wire arguments.
const canonical = (value: unknown): string => JSON.stringify(value, (_key, item: unknown) =>
  item && typeof item === "object" && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)))
    : item);

// Private `_meta` never reaches the guest frame.
const publicResult = ({ _meta: _private, ...rest }: Record<string, unknown>) => rest;
const text = (value: unknown) => typeof value === "string" ? value : undefined;

/** Per-Pi-session state for the experimental host. Every lookup is keyed by the tool call that produced the app. */
export function createAppsSession() {
  const links = new Map<string, AppsLink>();
  const pending: Pending[] = [];
  const calls = new Map<string, ToolCallRecord>();
  const MAX_CALLS = 100;
  const find = (toolCallId: string) => {
    const call = calls.get(toolCallId);
    if (!call) throw new Error("Unknown MCP app tool call");
    const link = links.get(call.server);
    if (!link) throw new Error("MCP server connection is unavailable");
    return { call, link };
  };
  return {
    link: (server: string, link: AppsLink) => { links.set(server, link); },
    unlink: (server: string, link: AppsLink) => { if (links.get(server) === link) links.delete(server); },
    recordResult(server: string, tool: string, args: unknown, result: Record<string, unknown>) {
      pending.push({ server, tool, args: canonical(args ?? {}), result });
      if (pending.length > 64) pending.shift();
    },
    onToolResult(event: { toolCallId: string; input: Record<string, unknown>; details?: unknown }) {
      const details = event.details as { server?: unknown; tool?: unknown } | undefined;
      const server = text(details?.server), tool = text(details?.tool);
      if (!server || !tool) return;
      const args = canonical(event.input);
      const index = pending.findIndex(p => p.server === server && p.tool === tool && p.args === args);
      if (index < 0) return;
      const [match] = pending.splice(index, 1);
      const uri = links.get(server)?.tools.get(tool)?.resourceUri;
      if (uri && match && calls.size >= MAX_CALLS) calls.delete(calls.keys().next().value as string);
      if (uri && match) calls.set(event.toolCallId, { server, tool, uri, input: event.input, result: publicResult(match.result) });
    },
    /** Pi does not read `_meta.ui.visibility`; app-only tools must stay out of the model's reach (including codemode). */
    hidesFromModel(toolName: string) {
      return [...links].some(([server, link]) => [...link.tools].some(([tool, meta]) =>
        !meta.visibility.includes("model") && `mcp__${server}__${tool}`.replace(/[^A-Za-z0-9_]/g, "_") === toolName));
    },
    describe(toolCallId: string) {
      const call = calls.get(toolCallId);
      return call ? { resourceUri: call.uri } : undefined;
    },
    async readApp(toolCallId: string, uri: string) {
      const { call, link } = find(toolCallId);
      if (uri !== call.uri) throw new Error("Resource was not announced by this tool call");
      const read = await link.request("resources/read", { uri }) as { contents?: Record<string, unknown>[] };
      const item = read.contents?.find(content => content.uri === uri);
      if (item?.mimeType !== APP_MIME) throw new Error("Unsupported MCP app resource type");
      const html = text(item.text) ?? (text(item.blob) ? Buffer.from(item.blob as string, "base64").toString("utf8") : undefined);
      if (html === undefined) throw new Error("MCP app resource has no content");
      if (html.length > 5_000_000) throw new Error("MCP app resource is too large");
      return { html, input: call.input, result: call.result };
    },
    async callTool(toolCallId: string, name: string, args: Record<string, unknown> | undefined) {
      const { link } = find(toolCallId);
      const meta: ToolMeta | undefined = link.tools.get(name);
      if (!meta?.visibility.includes("app")) throw new Error("Tool is not available to apps of this server");
      return publicResult(await link.request("tools/call", { name, arguments: args ?? {} }) as Record<string, unknown>);
    },
    /** Full teardown (Pi session shutdown, thread deletion, app quit). Never call it for a renderer reload. */
    dispose() { calls.clear(); pending.length = 0; links.clear(); },
  };
}
export type AppsSession = ReturnType<typeof createAppsSession>;
