import { MCP_APP_DENIED } from "../../shared/mcp-apps.js";
import { APP_MIME, AppError, FAILED, type AppsLink, type ToolMeta } from "./types.mjs";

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
  const MAX_CALLS = 100, MAX_PENDING = 32;
  // Detail stays main-side; the guest only ever sees fixed messages.
  const failed = (error: unknown): never => {
    if (error instanceof AppError) throw error;
    // Server and HTTP error text can carry secrets: log a fixed string and the JSON-RPC code only.
    const code = (error as { code?: unknown } | undefined)?.code;
    console.warn("MCP app request failed", typeof code === "number" ? code : "no code");
    throw new AppError(FAILED);
  };
  const find = (toolCallId: string) => {
    const call = calls.get(toolCallId);
    if (!call) throw new AppError("Unknown MCP app tool call");
    const link = links.get(call.server);
    if (!link) throw new AppError("MCP server connection is unavailable");
    return { call, link };
  };
  return {
    link: (server: string, link: AppsLink) => { links.set(server, link); },
    unlink: (server: string, link: AppsLink) => { if (links.get(server) === link) links.delete(server); },
    recordResult(server: string, tool: string, args: unknown, result: Record<string, unknown>) {
      pending.push({ server, tool, args: canonical(args ?? {}), result });
      if (pending.length > MAX_PENDING) pending.shift();
    },
    /**
     * Binds a finished MCP call to its Pi tool call. Pi's `toolCallId` never reaches the MCP wire, so the only
     * join key is server, tool and arguments. Exactly one finished candidate proves the match; none or several
     * (identical concurrent calls) fail closed: no app, the stock tool card stays.
     */
    onToolResult(event: { toolCallId: string; input: Record<string, unknown>; details?: unknown }) {
      const details = event.details as { server?: unknown; tool?: unknown } | undefined;
      const server = text(details?.server), tool = text(details?.tool);
      if (!server || !tool) return;
      const args = canonical(event.input);
      const matches = pending.filter(p => p.server === server && p.tool === tool && p.args === args);
      for (const match of matches) pending.splice(pending.indexOf(match), 1);
      const link = links.get(server);
      const uri = link?.tools.get(tool)?.resourceUri;
      const [match] = matches;
      if (matches.length !== 1 || !match || !uri || link?.hidden(tool)) return;
      if (calls.size >= MAX_CALLS) calls.delete(calls.keys().next().value as string);
      calls.set(event.toolCallId, { server, tool, uri, input: event.input, result: publicResult(match.result) });
    },
    /** End of an agent run: results that never reached a `tool_result` must not make later identical calls ambiguous. */
    clearPending() { pending.length = 0; },
    describe(toolCallId: string) {
      const call = calls.get(toolCallId);
      return call ? { resourceUri: call.uri } : undefined;
    },
    async readApp(toolCallId: string, uri: string) {
      const { call, link } = find(toolCallId);
      if (uri !== call.uri) throw new AppError("Resource was not announced by this tool call");
      const read = await link.request("resources/read", { uri }).catch(failed) as { contents?: Record<string, unknown>[] };
      const item = read.contents?.find(content => content.uri === uri);
      if (item?.mimeType !== APP_MIME) throw new AppError("Unsupported MCP app resource type");
      const html = text(item.text) ?? (text(item.blob) ? Buffer.from(item.blob as string, "base64").toString("utf8") : undefined);
      if (html === undefined) throw new AppError("MCP app resource has no content");
      if (html.length > 5_000_000) throw new AppError("MCP app resource is too large");
      return { html, input: call.input, result: call.result };
    },
    async callTool(toolCallId: string, name: string, args: Record<string, unknown> | undefined) {
      const { link } = find(toolCallId);
      const meta: ToolMeta | undefined = link.tools.get(name);
      // Stricter than the spec default: only tools that explicitly list `app` are guest-callable.
      if (!meta?.explicitApp || link.hidden(name)) throw new AppError(MCP_APP_DENIED);
      return publicResult(await link.request("tools/call", { name, arguments: args ?? {} }).catch(failed) as Record<string, unknown>);
    },
    /** Full teardown (Pi session shutdown, thread deletion, app quit). Never call it for a renderer reload. */
    dispose() { calls.clear(); pending.length = 0; links.clear(); },
  };
}
export type AppsSession = ReturnType<typeof createAppsSession>;
