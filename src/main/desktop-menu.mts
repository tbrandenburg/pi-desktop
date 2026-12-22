import type { MenuItemConstructorOptions } from "electron";
import type { ExtensionAPI, ExtensionContext, DefaultResourceLoader, SettingsManager } from "@earendil-works/pi-coding-agent";
import { z } from "zod";
import { createNativeApps, type NativeAppState } from "./native-apps.mjs";
import { changeTheme } from "./desktop-theme.mjs";
import type { DesktopTheme } from "../shared/desktop-theme.js";
import { actionLocations, type DesktopActions, type DesktopActionRequest, type DesktopNotice, type DesktopWidget, type WidgetAction } from "../shared/desktop-actions.js";

const location = z.enum(["menu", ...actionLocations]);
// Limit extensions to a small cross-platform namespace. Preserve common
// editing, application and OS shortcuts, even if a role is not currently shown.
const reservedKeys = new Set("ACFHIJNOPQRSVWXYZ");
const accelerator = z.string().regex(/^CmdOrCtrl\+Shift\+[A-Z]$/)
  .refine(value => !reservedKeys.has(value.slice(-1)));
const contribution = z.object({
  label: z.string().trim().min(1).max(120).regex(/^[^\x00-\x1f\x7f]+$/).nullable(),
  command: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/),
  location: location.optional(),
  locations: z.array(location).min(1).max(location.options.length).optional(),
  replace: z.boolean().optional(),
  accelerator: accelerator.optional(),
}).strict().refine(value => !(value.location && value.locations)
  && (value.label !== null || (!value.location && !value.locations && value.replace === undefined && value.accelerator === undefined))
  && (value.accelerator === undefined || (value.locations ?? [value.location ?? "menu"]).includes("menu")));
const livePrefix = "live-ui:";
const isLive = (id: string) => id.startsWith(livePrefix);
const displayId = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/);
const plain = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\x00-\x1f\x7f]+$/);
const status = z.object({ id: displayId, text: plain(160).nullable() }).strict();
const widget = z.object({
  id: displayId, title: plain(120).optional(),
  lines: z.array(plain(240)).min(1).max(12).nullable(),
  location: z.enum(actionLocations).default("sidebar"),
  actions: z.array(z.object({ label: plain(120), command: displayId }).strict()).max(4)
    .refine(items => new Set(items.map(item => item.command)).size === items.length).optional(),
  collapsible: z.boolean().optional(),
}).strict();
const prompt = z.union([
  z.object({ id: displayId, label: plain(120), text: z.string().min(1).max(8000)
    .regex(/^[^\x00-\x08\x0b\x0c\x0e-\x1f\x7f]+$/).refine(text => text.trim().length > 0) }).strict(),
  z.object({ id: displayId, text: z.null() }).strict(),
]);
const notice = z.object({ message: plain(240), type: z.enum(["info", "warning", "error"]).default("info") }).strict();
type Contribution = { command: string; label: string; locations: z.output<typeof location>[]; accelerator?: string };

// Bound the per-session display state; existing keys can always be updated or removed.
function update<T>(items: Map<string, T>, key: string, value: T | null) {
  if (value === null) return items.delete(key);
  if (!items.has(key) && items.size >= 16) return false;
  items.set(key, value);
  return true;
}
type RunCommand = (id: string, command: string, available: () => boolean) => Promise<void>;

export type ThreadResources = { resourceLoader: DefaultResourceLoader; settingsManager: SettingsManager; signal?: AbortSignal };

// A factory instance belongs to one Pi resource loader/session, never to the renderer.
export function createDesktopMenu(changed: () => void, notify: (notice: DesktopNotice) => void) {
  const apps = createNativeApps();
  type Session = {
    resources?: ThreadResources;
    apps: NativeAppState;
    theme?: DesktopTheme;
    items: Map<string, Contribution>;
    statuses: Map<string, DesktopActions["statuses"][number]>;
    widgets: Map<string, Omit<DesktopWidget, "actions"> & { actions?: WidgetAction[] }>;
    prompts: Map<string, DesktopActions["prompts"][number]>;
    exists: (command: string) => boolean;
    idle: () => boolean;
    cleanup: () => void;
    reportReload: (text: string, resume: boolean) => void;
  };
  const sessions = new Map<string, Session>();
  let selected: string | null = null;
  let revision = 0;
  const publish = () => { revision++; changed(); };
  const refresh = (id: string) => { if (selected === id) publish(); };
  const factory = (pi: ExtensionAPI, resources?: ThreadResources) => {
    const items = new Map<string, Contribution>();
    let context: ExtensionContext | undefined;
    let id: string | undefined;
    // Capture this opening's signal, not the next reload's mutable holder.
    const signal = resources?.signal;
    const cleanup = () => {
      signal?.removeEventListener("abort", cleanup);
      if (id && sessions.get(id) === session) {
        sessions.delete(id);
        if (selected === id) apps.clear();
        refresh(id);
      }
      context = undefined;
      id = undefined;
    };
    const session: Session = {
      resources, items, statuses: new Map(), widgets: new Map(), prompts: new Map(), apps: new Map(),
      exists: command => pi.getCommands().some(c => c.source === "extension" && c.name === command),
      idle: () => context?.isIdle() === true,
      cleanup,
      reportReload: (text, resume) => {
        if (context?.isIdle() && !context.hasPendingMessages()) pi.sendMessage({ customType: "pi-desktop:reload", content: text, display: true }, { triggerTurn: resume });
      },
    };
    pi.events.on("pi-desktop:menu", data => {
      const result = contribution.safeParse(data);
      if (!result.success) return;
      const { command, label, location, locations, replace, accelerator } = result.data;
      if (label === null) {
        if (items.delete(command) && id) refresh(id);
        return;
      }
      if (items.has(command) && !replace) return;
      items.set(command, { command, label, locations: [...new Set(locations ?? [location ?? "menu"])],
        ...(accelerator === undefined ? {} : { accelerator }) });
      if (id) refresh(id);
    });
    pi.events.on("pi-desktop:status", data => {
      const result = status.safeParse(data);
      if (!result.success) return;
      const { id: key, text } = result.data;
      if (isLive(key)) return;
      if (update(session.statuses, key, text === null ? null : { id: key, text }) && id) refresh(id);
    });
    pi.events.on("pi-desktop:widget", data => {
      const result = widget.safeParse(data);
      if (!result.success) return;
      const { id: key, title, lines, location, actions, collapsible } = result.data;
      if (isLive(key)) return;
      if (update(session.widgets, key, lines === null ? null : { id: key, title: title ?? key, lines, location,
        ...(actions === undefined ? {} : { actions }), ...(collapsible === undefined ? {} : { collapsible }) }) && id) refresh(id);
    });
    pi.events.on("pi-desktop:prompt", data => {
      const result = prompt.safeParse(data);
      if (!result.success) return;
      const value = result.data;
      if (isLive(value.id)) return;
      if (update(session.prompts, value.id, value.text === null ? null : value) && id) refresh(id);
    });
    pi.events.on("pi-desktop:app", data => {
      if (apps.change(session.apps, data) && id && sessions.get(id) === session) refresh(id);
    });
    pi.events.on("pi-desktop:theme", data => {
      const next = changeTheme(session.theme, data);
      if (next === session.theme) return;
      if (next) session.theme = next; else delete session.theme;
      if (id && sessions.get(id) === session) refresh(id);
    });
    pi.events.on("pi-desktop:notify", data => {
      const result = notice.safeParse(data);
      if (result.success && id && selected === id && sessions.get(id) === session) notify(result.data);
    });
    pi.on("session_start", (_event, ctx) => {
      // The supervisor can abort a cold open while another startup hook awaits.
      if (signal?.aborted) return;
      context = ctx;
      id = ctx.sessionManager.getSessionId();
      if (selected === id) apps.clear();
      sessions.set(id, session);
      signal?.addEventListener("abort", cleanup, { once: true });
      refresh(id);
    });
    pi.on("agent_start", () => { if (id) refresh(id); });
    pi.on("agent_settled", () => { if (id) refresh(id); });
    pi.on("session_shutdown", cleanup);
  };
  const select = (id: string | null) => {
    if (selected === id) return;
    apps.clear();
    selected = id;
    publish();
  };
  const menu = (run: RunCommand): MenuItemConstructorOptions[] => {
    const id = selected;
    const session = id ? sessions.get(id) : undefined;
    if (!id || !session) return [];
    const submenu: MenuItemConstructorOptions[] = [];
    const claimed = new Set<string>();
    for (const item of session.items.values()) {
      const { command, label, locations, accelerator } = item;
      if (!locations.includes("menu") || !session.exists(command)) continue;
      const available = () => selected === id && sessions.get(id) === session
        && session.items.get(command) === item && session.exists(command) && session.idle();
      const shortcut = accelerator && !claimed.has(accelerator) ? accelerator : undefined;
      if (shortcut) claimed.add(shortcut);
      submenu.push({ label, enabled: session.idle(), ...(shortcut ? { accelerator: shortcut } : {}), click: () => {
        if (available()) void run(id, command, available);
      } });
    }
    return submenu.length ? [{ label: "Extensions", submenu }] : [];
  };
  const actions = (): DesktopActions => {
    const session = selected ? sessions.get(selected) : undefined;
    const items: DesktopActions["items"] = [];
    if (session) for (const { command, label, locations } of session.items.values()) {
      if (!session.exists(command)) continue;
      for (const location of locations) if (location !== "menu") {
        items.push({ command, label, location, enabled: session.idle() });
      }
    }
    return { threadId: selected, revision, items,
      statuses: [...(session?.statuses.values() ?? [])],
      widgets: session ? [...session.widgets.values()].map(({ actions, ...widget }) => ({
        ...widget, ...(actions === undefined ? {} : { actions: actions.filter(action => session.exists(action.command))
          .map(action => ({ ...action, enabled: session.idle() })) }),
      })) : [],
      prompts: [...(session?.prompts.values() ?? [])],
      apps: [...(session?.apps.values() ?? [])].map(apps.descriptor),
      ...(session?.theme ? { theme: session.theme } : {}) };
  };
  const runAction = async (request: DesktopActionRequest, run: RunCommand) => {
    const { threadId, command, location, widgetId } = request;
    const session = sessions.get(threadId);
    if (!session) return;
    const contributed = () => {
      if (widgetId === undefined) return session.items.get(command)?.locations.includes(location) === true;
      const widget = session.widgets.get(widgetId);
      return widget?.location === location && widget.actions?.some(action => action.command === command) === true;
    };
    const available = () => selected === threadId && revision === request.revision
      && sessions.get(threadId) === session && contributed() && session.exists(command) && session.idle();
    if (available()) await run(threadId, command, available);
  };
  const runLiveUi = (threadId: string, input: unknown): string => {
    const session = sessions.get(threadId);
    if (!session) throw new Error("No live desktop session.");
    const { operation, ...fields } = z.object({
      operation: z.enum(["list", "widget", "status", "prompt", "reset"]),
    }).passthrough().parse(input);
    if (operation === "list" || operation === "reset") {
      if (Object.keys(fields).length) throw new Error("Only operation is allowed.");
      const owned = <T extends { id: string }>(items: Map<string, T>) =>
        [...items.values()].filter(item => isLive(item.id)).map(item => ({ ...item, id: item.id.slice(livePrefix.length) }));
      if (operation === "list") return JSON.stringify({
        widgets: owned(session.widgets), statuses: owned(session.statuses), prompts: owned(session.prompts),
      });
      for (const items of [session.widgets, session.statuses, session.prompts]) {
        for (const key of items.keys()) if (isLive(key)) items.delete(key);
      }
      refresh(threadId);
      return "Live UI reset.";
    }
    const rawId = displayId.parse(fields.id);
    const key = displayId.parse(livePrefix + rawId);
    const data = { ...fields, id: key };
    let accepted: boolean;
    let removing: boolean;
    switch (operation) {
      case "widget": {
        const { title, lines, location, collapsible } = widget.omit({ actions: true }).parse(data);
        removing = lines === null;
        accepted = update(session.widgets, key, lines === null ? null : {
          id: key, title: title ?? rawId, lines, location,
          ...(collapsible === undefined ? {} : { collapsible }),
        });
        break;
      }
      case "status": {
        const { text } = status.parse(data);
        removing = text === null;
        accepted = update(session.statuses, key, text === null ? null : { id: key, text });
        break;
      }
      case "prompt": {
        const value = prompt.parse(data);
        removing = value.text === null;
        accepted = update(session.prompts, key, value.text === null ? null : value);
        break;
      }
    }
    if (!accepted && !removing) throw new Error("Desktop contribution limit reached (16 per kind, shared with extensions).");
    if (accepted) refresh(threadId);
    return removing ? "Live UI contribution removed." : "Live UI contribution updated.";
  };
  return { factory, select, refresh, menu, actions, runAction, runLiveUi,
    remove: (id: string) => sessions.get(id)?.cleanup(),
    resources: (id: string) => sessions.get(id)?.resources,
    reportReload: (id: string, text: string, resume: boolean) => sessions.get(id)?.reportReload(text, resume),
    appFrames: apps.frames,
    beginOpenApp: (threadId: string, version: number) =>
      apps.beginOpen(selected === threadId ? sessions.get(threadId)?.apps : undefined, version),
    openApp: (threadId: string, version: number, ticket: number | undefined) =>
      apps.open(threadId, selected === threadId ? sessions.get(threadId)?.apps : undefined, version, ticket),
    revokeAppDocument: apps.revokeDocument,
    releaseApp: apps.release,
    callApp: (threadId: string, url: string, name: string, args: string) => {
      const session = sessions.get(threadId);
      return apps.call(threadId, url, selected === threadId ? session?.apps : undefined,
        () => selected === threadId && sessions.get(threadId) === session && session?.idle() === true, name, args);
    },
  };
}
