import type { McpTransportFactory } from "@earendil-works/pi-coding-agent";
import type { AppsSession } from "./session.mjs";
import { APP_MIME, UI_EXTENSION, type AppsLink, type ToolMeta } from "./types.mjs";

type Transport = ReturnType<McpTransportFactory>;
type Message = Parameters<Transport["send"]>[0];
type Raw = Record<string, unknown>;
const record = (value: unknown): Raw | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Raw : undefined;
const OWN = "pi-desktop-apps-";
const TIMEOUT_MS = 30_000, MAX_OWN = 8;
const BLOCKED = "This MCP tool is only available to its app.";

/** Visibility defaults to model+app per the MCP Apps specification. */
export function toolMeta(tool: Raw): ToolMeta {
  const meta = record(tool._meta);
  const ui = record(meta?.ui);
  const uri = ui?.resourceUri ?? meta?.["ui/resourceUri"];
  const visibility = Array.isArray(ui?.visibility)
    ? ui.visibility.filter((item): item is string => item === "model" || item === "app")
    : ["model", "app"];
  return { ...(typeof uri === "string" && uri.startsWith("ui://") ? { resourceUri: uri } : {}), visibility, explicitApp: Array.isArray(ui?.visibility) && visibility.includes("app") };
}

/**
 * Wraps one Pi MCP transport. It advertises the apps capability, observes
 * tools/list and tools/call replies (Pi drops `_meta`), and lets the host send
 * requests over the same already-authenticated connection with its own ids.
 */
export function wrapTransport(inner: Transport, server: string, session: AppsSession, hidden: (tool: string) => boolean = () => false): Transport {
  const sent = new Map<unknown, { method: string; params?: Raw }>();
  const own = new Map<string, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  const tools = new Map<string, ToolMeta>();
  let counter = 0;
  let staged: Map<string, ToolMeta> | undefined;
  let deliver: ((message: Parameters<Transport["send"]>[0]) => void) | undefined;
  const rejectOwn = (reason: string) => {
    for (const pending of own.values()) pending.reject(new Error(reason));
    own.clear();
  };
  const link: AppsLink = {
    tools, hidden,
    request: (method, params) => new Promise((resolve, reject) => {
      if (own.size >= MAX_OWN) return reject(new Error("Too many pending MCP app requests"));
      const id = OWN + ++counter;
      const timer = setTimeout(() => { own.delete(id); reject(new Error("MCP app request timed out")); }, TIMEOUT_MS);
      own.set(id, {
        resolve: value => { clearTimeout(timer); resolve(value); },
        reject: error => { clearTimeout(timer); reject(error); },
      });
      inner.send({ jsonrpc: "2.0", id, method, params } as Message).catch((error: unknown) => {
        own.delete(id);
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      });
    }),
  };
  session.link(server, link);
  const observe = (message: Raw) => {
    const request = sent.get(message.id);
    if (!request) return;
    sent.delete(message.id);
    if (message.error) return;
    const result = record(message.result);
    if (!result) return;
    if (request.method === "tools/list" && Array.isArray(result.tools)) {
      // Pages are staged and swapped in only after the last one: a failed or partial refresh never changes the live map.
      if (request.params?.cursor === undefined) staged = new Map();
      if (!staged) return;
      for (const tool of result.tools) {
        const item = record(tool);
        if (typeof item?.name === "string") staged.set(item.name, toolMeta(item));
      }
      if (typeof result.nextCursor === "string" && result.nextCursor !== "") return;
      tools.clear();
      for (const [name, meta] of staged) tools.set(name, meta);
      staged = undefined;
    } else if (request.method === "tools/call" && typeof request.params?.name === "string" && tools.get(request.params.name)?.resourceUri) {
      session.recordResult(server, request.params.name, record(request.params.arguments) ?? {}, result);
    }
  };
  return {
    start: () => inner.start(),
    send(message, options) {
      // Pi's client never batches; a batch would bypass the per-call guard below.
      if (Array.isArray(message)) return Promise.reject(new Error("JSON-RPC batches are not supported"));
      const raw = record(message) ?? {};
      if (typeof raw.method !== "string") return inner.send(message, options);
      const name = record(raw.params)?.name;
      // Pi-originated calls (model, codemode, nested) may not reach tools hidden from the model, whatever their Pi name.
      if (raw.method === "tools/call" && raw.id !== undefined && typeof name === "string" && tools.has(name) && !tools.get(name)?.visibility.includes("model")) {
        const reply = { jsonrpc: "2.0", id: raw.id, error: { code: -32602, message: BLOCKED } } as Message;
        if (!deliver) return Promise.reject(new Error(BLOCKED));
        queueMicrotask(() => deliver?.(reply));
        return Promise.resolve();
      }
      if (raw.id !== undefined) {
        sent.set(raw.id, { method: raw.method, params: record(raw.params) });
        // Cancelled or never-answered requests must not accumulate.
        if (sent.size > 256) sent.delete(sent.keys().next().value);
      }
      if (raw.method !== "initialize") return inner.send(message, options);
      const params = record(raw.params) ?? {};
      const capabilities = record(params.capabilities) ?? {};
      const extensions = { ...record(capabilities.extensions), [UI_EXTENSION]: { mimeTypes: [APP_MIME] } };
      return inner.send({ ...raw, params: { ...params, capabilities: { ...capabilities, extensions } } } as Message, options);
    },
    async close() {
      rejectOwn("MCP connection closed");
      session.unlink(server, link);
      await inner.close();
    },
    onMessage: listener => { deliver = listener; return inner.onMessage(message => {
      const raw = record(message) ?? {};
      const pending = typeof raw.id === "string" ? own.get(raw.id) : undefined;
      if (pending) {
        own.delete(raw.id as string);
        if (raw.error) pending.reject(new Error(String(record(raw.error)?.message ?? "MCP request failed")));
        else pending.resolve(raw.result);
        return;
      }
      if (raw.method === undefined) observe(raw);
      listener(message);
    }); },
    onError: listener => inner.onError(listener),
    onClose: listener => inner.onClose(() => { rejectOwn("MCP connection closed"); listener(); }),
    ...(inner.setProtocolVersion ? { setProtocolVersion: (version: string) => inner.setProtocolVersion?.(version) } : {}),
  };
}

/** Pi exports `createMcpExtension` but not its default transport factory; load it from the pinned package. */
export async function loadDefaultTransport(): Promise<McpTransportFactory> {
  const url = new URL("./extensions/mcp/runtime.js", import.meta.resolve("@earendil-works/pi-coding-agent"));
  const runtime = await import(url.href) as { createDefaultTransport?: McpTransportFactory };
  if (typeof runtime.createDefaultTransport !== "function") throw new Error("Pi MCP runtime does not export createDefaultTransport");
  return runtime.createDefaultTransport;
}

/** Mirrors Pi's `getMcpToolExposure` (exact name, then `*` patterns, then the server default) for the one value that matters: `hidden`. */
export function hiddenIn(source: object): (tool: string) => boolean {
  const config = record(source) ?? {};
  if (config.enabled === false) return () => true;
  const overrides = record(config.toolExposure) ?? {};
  const patterns = Object.entries(overrides).filter(([key]) => key.includes("*"))
    .map(([key, value]) => [new RegExp("^" + key.split("*").map(part => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*") + "$"), value] as const);
  return tool => (overrides[tool] ?? patterns.find(([re]) => re.test(tool))?.[1] ?? config.exposure) === "hidden";
}

export const createAppsTransportFactory = (base: McpTransportFactory, session: AppsSession): McpTransportFactory =>
  (entry, cwd, auth) => wrapTransport(base(entry, cwd, auth), entry.name, session, hiddenIn(entry.config));
