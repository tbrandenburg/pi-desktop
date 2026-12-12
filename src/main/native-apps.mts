import { z } from "zod";
import { createFrames } from "./app-frames.mjs";
import { APP_DENIED, type NativeApp } from "../shared/native-apps.js";

const id = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/);
type Handler = (args: Record<string, unknown>) => unknown;
const handler = z.custom<Handler>(value => typeof value === "function");
const contribution = z.union([
  z.object({ id, html: z.null() }).strict(),
  z.object({ id, title: z.string().trim().min(1).max(120).regex(/^[^\x00-\x1f\x7f]+$/).optional(),
    location: z.literal("right-sidebar"), html: z.string().min(1).max(256 * 1024),
    tools: z.record(id, handler).refine(tools => Object.keys(tools).length <= 4).optional() }).strict(),
]);
const resultSchema = z.object({
  content: z.array(z.object({ type: z.literal("text"), text: z.string().max(8192) }).strict()).max(8),
  structuredContent: z.record(z.string(), z.json()).optional(), isError: z.boolean().optional(),
}).strict();
type App = NativeApp & { html: string; tools: Record<string, Handler> };
export type NativeAppState = App | undefined;
type Mounted = { threadId: string; app: App; url: string };
const deny = (): never => { throw new Error(APP_DENIED); };

/** One app per live session, one mounted frame in the selected sidebar. */
export function createNativeApps() {
  const frames = createFrames();
  let version = 0;
  let opening = 0;
  let mounted: Mounted | undefined;
  const busy = new WeakSet<App>();
  const clear = () => { opening++; mounted = undefined; frames.clear(); };
  const change = (current: NativeAppState, raw: unknown): NativeAppState => {
    const parsed = contribution.safeParse(raw);
    if (!parsed.success || parsed.data.id.startsWith("live-ui:")) return current;
    const value = parsed.data;
    if (value.html === null) return current?.id === value.id ? undefined : current;
    if (current && current.id !== value.id) return current;
    return { id: value.id, title: value.title ?? value.id, version: ++version,
      html: value.html, tools: value.tools ?? {} };
  };
  const descriptor = (app: App): NativeApp => ({ id: app.id, title: app.title, version: app.version });
  // Reserve before asynchronous ownership verification; only the newest eligible open can commit.
  const beginOpen = (app: NativeAppState, wantedVersion: number) =>
    app?.version === wantedVersion ? ++opening : undefined;
  const open = (threadId: string, app: NativeAppState, wantedVersion: number, ticket: number | undefined) => {
    if (!app || app.version !== wantedVersion || ticket !== opening) return deny();
    clear();
    const url = frames.add(threadId, app.html);
    mounted = { threadId, app, url };
    return { url, hasTools: Object.keys(app.tools).length > 0 };
  };
  const release = (threadId: string, url: string) => {
    if (mounted?.threadId === threadId && mounted.url === url) {
      mounted = undefined;
      frames.release(threadId, url);
    }
  };
  const revokeDocument = (url: string) => {
    // A same-document fragment does not change the lease identity.
    if (mounted && mounted.url === url.split("#", 1)[0]) release(mounted.threadId, mounted.url);
  };
  const call = async (threadId: string, url: string, app: NativeAppState, idle: () => boolean, name: string, raw: string) => {
    const frame = mounted;
    if (!frame || frame.threadId !== threadId || frame.url !== url || frame.app !== app ||
        !idle() || busy.has(frame.app) || !Object.hasOwn(frame.app.tools, name)) return deny();
    busy.add(frame.app);
    try {
      if (raw.length > 16384) throw new Error("Invalid arguments");
      const args = z.record(z.string(), z.unknown()).parse(JSON.parse(raw));
      // Explicitly contributed handler only, never a Pi tool lookup.
      const result = await frame.app.tools[name]!(args);
      if (mounted !== frame || !idle()) return deny();
      const encoded = JSON.stringify(result);
      if (!encoded || encoded.length > 64 * 1024) throw new Error("Request failed");
      return resultSchema.parse(JSON.parse(encoded));
    } catch { throw new Error("Request failed"); }
    finally { busy.delete(frame.app); }
  };
  return { frames, clear, change, descriptor, beginOpen, open, release, revokeDocument, call };
}
