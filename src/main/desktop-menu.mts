import type { MenuItemConstructorOptions } from "electron";
import type { ExtensionFactory, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { z } from "zod";
import type { DesktopActions, DesktopActionRequest } from "../shared/desktop-actions.js";

const contribution = z.object({
  label: z.string().trim().min(1).max(120).regex(/^[^\x00-\x1f\x7f]+$/),
  command: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/),
  location: z.enum(["menu", "sidebar", "composer"]).default("menu"),
}).strict();
type Contribution = z.output<typeof contribution>;
type RunCommand = (id: string, command: string, available: () => boolean) => Promise<void>;

// A factory instance belongs to one Pi resource loader/session, never to the renderer.
export function createDesktopMenu(changed: () => void) {
  type Session = { items: Map<string, Contribution>; exists: (command: string) => boolean; idle: () => boolean };
  const sessions = new Map<string, Session>();
  let selected: string | null = null;
  let revision = 0;
  const publish = () => { revision++; changed(); };
  const refresh = (id: string) => { if (selected === id) publish(); };
  const factory: ExtensionFactory = pi => {
    const items = new Map<string, Contribution>();
    let context: ExtensionContext | undefined;
    let id: string | undefined;
    const session: Session = {
      items,
      exists: command => pi.getCommands().some(c => c.source === "extension" && c.name === command),
      idle: () => context?.isIdle() === true,
    };
    pi.events.on("pi-desktop:menu", data => {
      const result = contribution.safeParse(data);
      if (!result.success) return;
      const { command } = result.data;
      if (items.has(command)) return;
      items.set(command, result.data);
      if (id) refresh(id);
    });
    pi.on("session_start", (_event, ctx) => {
      context = ctx;
      id = ctx.sessionManager.getSessionId();
      sessions.set(id, session);
      refresh(id);
    });
    pi.on("agent_start", () => { if (id) refresh(id); });
    pi.on("agent_settled", () => { if (id) refresh(id); });
    pi.on("session_shutdown", () => {
      if (id && sessions.get(id) === session) {
        sessions.delete(id);
        refresh(id);
      }
      context = undefined;
    });
  };
  const select = (id: string | null) => {
    if (selected === id) return;
    selected = id;
    publish();
  };
  const remove = (id: string) => {
    sessions.delete(id);
    refresh(id);
  };
  const menu = (run: RunCommand): MenuItemConstructorOptions[] => {
    const id = selected;
    const session = id ? sessions.get(id) : undefined;
    if (!id || !session) return [];
    const submenu: MenuItemConstructorOptions[] = [];
    for (const { command, label, location } of session.items.values()) {
      if (location !== "menu" || !session.exists(command)) continue;
      const available = () => selected === id && sessions.get(id) === session
        && session.exists(command) && session.idle();
      submenu.push({ label, enabled: session.idle(), click: () => {
        if (available()) void run(id, command, available);
      } });
    }
    return submenu.length ? [{ label: "Extensions", submenu }] : [];
  };
  const actions = (): DesktopActions => {
    const session = selected ? sessions.get(selected) : undefined;
    const items: DesktopActions["items"] = [];
    if (session) for (const { command, label, location } of session.items.values()) {
      if (location !== "menu" && session.exists(command)) {
        items.push({ command, label, location, enabled: session.idle() });
      }
    }
    return { threadId: selected, revision, items };
  };
  const runAction = async (request: DesktopActionRequest, run: RunCommand) => {
    const { threadId, command, location } = request;
    const session = sessions.get(threadId);
    if (!session) return;
    const available = () => selected === threadId && revision === request.revision
      && sessions.get(threadId) === session && session.items.get(command)?.location === location
      && session.exists(command) && session.idle();
    if (available()) await run(threadId, command, available);
  };
  return { factory, select, remove, menu, actions, runAction };
}
