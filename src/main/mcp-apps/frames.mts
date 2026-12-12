import { randomUUID } from "node:crypto";
import { MCP_APPS_SCHEME } from "../../shared/mcp-apps.js";

// Opaque origin, no network, no nested frames or navigation. Resource-declared CSP domains are ignored.
export const FRAME_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; media-src data:; font-src data:; connect-src 'none'; frame-src 'none'; base-uri 'none'; object-src 'none'; form-action 'none'; sandbox allow-scripts";

/** Documents for guest frames, scoped to the thread that loaded them; served until released or dropped. */
export function createFrames() {
  const frames = new Map<string, { threadId: string; html: string }>();
  let generation = 0;
  const tokenOf = (url: string) => {
    try {
      const parsed = new URL(url);
      return parsed.protocol === MCP_APPS_SCHEME + ":" && parsed.pathname === "/" ? parsed.hostname : undefined;
    } catch { return undefined; }
  };
  return {
    add(threadId: string, html: string) {
      const token = randomUUID();
      frames.set(token, { threadId, html });
      return `${MCP_APPS_SCHEME}://${token}/`;
    },
    release(threadId: string, url: string) {
      const token = tokenOf(url);
      if (token && frames.get(token)?.threadId === threadId) frames.delete(token);
    },
    /** Bumped whenever frames are dropped, so in-flight loads can tell they went stale. */
    generation: () => generation,
    dropThread(threadId: string) {
      generation++;
      for (const [token, frame] of frames) if (frame.threadId === threadId) frames.delete(token);
    },
    clear: () => { generation++; frames.clear(); },
    size: () => frames.size,
    serve(url: string) {
      const token = tokenOf(url);
      const frame = token ? frames.get(token) : undefined;
      if (!frame) return new Response("Not found", { status: 404 });
      return new Response(frame.html, { headers: {
        "content-type": "text/html; charset=utf-8", "content-security-policy": FRAME_CSP,
        "cache-control": "no-store", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff",
      } });
    },
  };
}
export type Frames = ReturnType<typeof createFrames>;
