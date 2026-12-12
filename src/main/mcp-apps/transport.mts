import type { McpTransportFactory } from "@earendil-works/pi-coding-agent";
import type { AppsSession } from "./session.mjs";
import { APP_MIME, UI_EXTENSION, type AppsLink, type ToolMeta } from "./types.mjs";

type Transport = ReturnType<McpTransportFactory>;
type Message = Parameters<Transport["send"]>[0];
type Raw = Record<string, unknown>;
const record = (value: unknown): Raw | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Raw : undefined;
const OWN = "pi-desktop-apps-";
const TIMEOUT_MS = 30_000;

/** Visibility defaults to model+app per the MCP Apps specification. */
export function toolMeta(tool: Raw): ToolMeta {
  const meta = record(tool._meta);
  const ui = record(meta?.ui);
  const uri = ui?.resourceUri ?? meta?.["ui/resourceUri"];
  const visibility = Array.isArray(ui?.visibility)
    ? ui.visibility.filter((item): item is string => item === "model" || item === "app")
    : ["model", "app"];
  return { ...(typeof uri === "string" && uri.startsWith("ui://") ? { resourceUri: uri } : {}), visibility };
}

/**
 * Wraps one Pi MCP transport. It advertises the apps capability, observes
 * tools/list and tools/call replies (Pi drops `_meta`), and lets the host send
 * requests over the same already-authenticated connection with its own ids.
 */
export function wrapTransport(inner: Transport, server: string, session: AppsSession): Transport {
  const sent = new Map<unknown, { method: string; params?: Raw }>();
  const own = new Map<string, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  const tools = new Map<string, ToolMeta>();
  let counter = 0;
  const link: AppsLink = {
    tools,
    request: (method, params) => new Promise((resolve, reject) => {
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
      if (request.params?.cursor === undefined) tools.clear();
      for (const tool of result.tools) {
        const item = record(tool);
        if (typeof item?.name === "string") tools.set(item.name, toolMeta(item));
      }
    } else if (request.method === "tools/call" && typeof request.params?.name === "string") {
      session.recordResult(server, request.params.name, record(request.params.arguments) ?? {}, result);
    }
  };
  return {
    start: () => inner.start(),
    send(message, options) {
      const raw = record(message) ?? {};
      if (typeof raw.method !== "string") return inner.send(message, options);
      if (raw.id !== undefined) sent.set(raw.id, { method: raw.method, params: record(raw.params) });
      if (raw.method !== "initialize") return inner.send(message, options);
      const params = record(raw.params) ?? {};
      const capabilities = record(params.capabilities) ?? {};
      const extensions = { ...record(capabilities.extensions), [UI_EXTENSION]: { mimeTypes: [APP_MIME] } };
      return inner.send({ ...raw, params: { ...params, capabilities: { ...capabilities, extensions } } } as Message, options);
    },
    async close() {
      for (const pending of own.values()) pending.reject(new Error("MCP connection closed"));
      own.clear();
      session.unlink(server, link);
      await inner.close();
    },
    onMessage: listener => inner.onMessage(message => {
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
    }),
    onError: listener => inner.onError(listener),
    onClose: listener => inner.onClose(listener),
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

export const createAppsTransportFactory = (base: McpTransportFactory, session: AppsSession): McpTransportFactory =>
  (entry, cwd, auth) => wrapTransport(base(entry, cwd, auth), entry.name, session);
