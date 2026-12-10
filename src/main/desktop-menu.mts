import type { MenuItemConstructorOptions } from "electron";
import type { ExtensionFactory, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { z } from "zod";

const contribution = z.object({
  label: z.string().trim().min(1).max(120).regex(/^[^\x00-\x1f\x7f]+$/),
  command: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/),
}).strict();

// A factory instance belongs to one Pi resource loader/session, never to the renderer.
export function createDesktopMenu(changed: () => void) {
  type Session = { items: Map<string, string>; exists: (command: string) => boolean; idle: () => boolean };
  const sessions = new Map<string, Session>();
  let selected: string | null = null;
  const refresh = (id: string) => { if (selected === id) changed(); };
  const factory: ExtensionFactory = pi => {
    const items = new Map<string, string>();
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
      const { label, command } = result.data;
      if (items.has(command)) return;
      items.set(command, label);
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
    changed();
  };
  const remove = (id: string) => {
    sessions.delete(id);
    refresh(id);
  };
  const menu = (run: (id: string, command: string, available: () => boolean) => Promise<void>): MenuItemConstructorOptions[] => {
    const id = selected;
    const session = id ? sessions.get(id) : undefined;
    if (!id || !session) return [];
    const submenu: MenuItemConstructorOptions[] = [];
    for (const [command, label] of session.items) {
      if (!session.exists(command)) continue;
      const available = () => selected === id && sessions.get(id) === session
        && session.exists(command) && session.idle();
      submenu.push({ label, enabled: session.idle(), click: () => {
        if (available()) void run(id, command, available);
      } });
    }
    return submenu.length ? [{ label: "Extensions", submenu }] : [];
  };
  return { factory, select, remove, menu };
}
