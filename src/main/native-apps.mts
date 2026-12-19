import { z } from "zod";
import { createFrames } from "./app-frames.mjs";
import { APP_DENIED, MAX_NATIVE_APPS, type NativeApp } from "../shared/native-apps.js";
import { actionLocations } from "../shared/desktop-actions.js";

const id = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/);
type Handler = (args: Record<string, unknown>) => unknown;
const handler = z.custom<Handler>(value => typeof value === "function");
const contribution = z.union([
  z.object({ id, html: z.null() }).strict(),
  z.object({ id, title: z.string().trim().min(1).max(120).regex(/^[^\x00-\x1f\x7f]+$/).optional(),
    location: z.enum(actionLocations), html: z.string().min(1).max(256 * 1024),
    tools: z.record(id, handler).refine(tools => Object.keys(tools).length <= 4).optional() }).strict(),
]);
const resultSchema = z.object({
  content: z.array(z.object({ type: z.literal("text"), text: z.string().max(8192) }).strict()).max(8),
  structuredContent: z.record(z.string(), z.json()).optional(), isError: z.boolean().optional(),
}).strict();
type App = NativeApp & { html: string; tools: Record<string, Handler> };
export type NativeAppState = Map<string, App>;
type Mounted = { threadId: string; app: App; url: string };
const deny = (): never => { throw new Error(APP_DENIED); };

/** Bounded contributions per live session; independent leases in the selected session. */
export function createNativeApps() {
  const frames = createFrames();
  let version = 0, opening = 0;
  const tickets = new Map<number, number>();
  const mounted = new Map<number, Mounted>();
  // The pending handler limit survives replacement, removal and remount of an ID.
  const busy = new WeakMap<NativeAppState, Set<string>>();
  const clear = () => { tickets.clear(); mounted.clear(); frames.clear(); };
  const drop = (app: App) => {
    tickets.delete(app.version);
    const frame = mounted.get(app.version);
    if (frame) { mounted.delete(app.version); frames.release(frame.threadId, frame.url); }
  };
  const change = (state: NativeAppState, raw: unknown): boolean => {
    const parsed = contribution.safeParse(raw);
    if (!parsed.success || parsed.data.id.startsWith("live-ui:")) return false;
    const value = parsed.data;
    const current = state.get(value.id);
    if (value.html === null) {
      if (!current) return false;
      drop(current);
      return state.delete(value.id);
    }
    if (!current && state.size >= MAX_NATIVE_APPS) return false;
    if (current) drop(current);
    state.set(value.id, { id: value.id, title: value.title ?? value.id, location: value.location, version: ++version,
      html: value.html, tools: value.tools ?? {} });
    return true;
  };
  const descriptor = ({ id, title, location, version }: App): NativeApp => ({ id, title, location, version });
  const find = (state: NativeAppState | undefined, wantedVersion: number) =>
    state && [...state.values()].find(app => app.version === wantedVersion);
  // Versions are globally unique inside this registry. Reserve per version before
  // async ownership verification, so simultaneous sibling opens cannot race.
  const beginOpen = (state: NativeAppState | undefined, wantedVersion: number) => {
    if (!find(state, wantedVersion)) return undefined;
    const ticket = ++opening;
    tickets.set(wantedVersion, ticket);
    return ticket;
  };
  const open = (threadId: string, state: NativeAppState | undefined, wantedVersion: number, ticket: number | undefined) => {
    const app = find(state, wantedVersion);
    if (!app || ticket === undefined || tickets.get(wantedVersion) !== ticket) return deny();
    drop(app);
    const url = frames.add(threadId, app.html);
    mounted.set(app.version, { threadId, app, url });
    return { url, hasTools: Object.keys(app.tools).length > 0 };
  };
  const findFrame = (url: string) => [...mounted.values()].find(frame => frame.url === url);
  const release = (threadId: string, url: string) => {
    const frame = findFrame(url);
    if (frame?.threadId === threadId) {
      mounted.delete(frame.app.version);
      frames.release(threadId, url);
    }
  };
  const revokeDocument = (url: string) => {
    const frame = findFrame(url.split("#", 1)[0]!);
    if (frame) release(frame.threadId, frame.url);
  };
  const call = async (threadId: string, url: string, state: NativeAppState | undefined, idle: () => boolean, name: string, raw: string) => {
    const frame = findFrame(url);
    if (!frame || !state || frame.threadId !== threadId || state.get(frame.app.id) !== frame.app ||
        !idle() || !Object.hasOwn(frame.app.tools, name)) return deny();
    const pending = busy.get(state) ?? new Set<string>();
    if (pending.has(frame.app.id) || pending.size >= MAX_NATIVE_APPS) return deny();
    busy.set(state, pending);
    pending.add(frame.app.id);
    try {
      if (raw.length > 16384) throw new Error("Invalid arguments");
      const args = z.record(z.string(), z.unknown()).parse(JSON.parse(raw));
      // Explicitly contributed handler only, never a Pi tool lookup.
      const result = await frame.app.tools[name]!(args);
      if (mounted.get(frame.app.version) !== frame || state.get(frame.app.id) !== frame.app || !idle()) return deny();
      const encoded = JSON.stringify(result);
      if (!encoded || encoded.length > 64 * 1024) throw new Error("Request failed");
      return resultSchema.parse(JSON.parse(encoded));
    } catch { throw new Error("Request failed"); }
    finally { pending.delete(frame.app.id); }
  };
  return { frames, clear, change, descriptor, beginOpen, open, release, revokeDocument, call };
}
