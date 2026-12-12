import { randomUUID } from "node:crypto";
import { APP_SCHEME } from "../shared/native-apps.js";

// Opaque origin, no network, no nested frames or navigation. Resource-declared CSP domains are ignored.
export const FRAME_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; media-src data:; font-src data:; connect-src 'none'; frame-src 'none'; base-uri 'none'; object-src 'none'; form-action 'none'; sandbox allow-scripts";

/** Documents for guest frames, scoped to the thread that loaded them; served until released or dropped. */
export function createFrames() {
  const frames = new Map<string, { threadId: string; html: string }>();
  let generation = 0;
  const tokenOf = (url: string) => {
    try {
      const parsed = new URL(url);
      return parsed.protocol === APP_SCHEME + ":" && parsed.pathname === "/" ? parsed.hostname : undefined;
    } catch { return undefined; }
  };
  return {
    add(threadId: string, html: string) {
      const token = randomUUID();
      frames.set(token, { threadId, html });
      return `${APP_SCHEME}://${token}/`;
    },
    release(threadId: string, url: string) {
      const token = tokenOf(url);
      if (token && frames.get(token)?.threadId === threadId) frames.delete(token);
    },
    /** Bumped when every frame is cleared (renderer reload), so in-flight loads can tell they went stale. */
    generation: () => generation,
    dropThread(threadId: string) {
      for (const [token, frame] of frames) if (frame.threadId === threadId) frames.delete(token);
    },
    /** A navigated guest document has lost its lease, whichever thread loaded it. */
    revoke(url: string) {
      const token = tokenOf(url);
      if (token) frames.delete(token);
    },
    clear: () => { generation++; frames.clear(); },
    size: () => frames.size,
    has: (threadId: string) => [...frames.values()].some(frame => frame.threadId === threadId),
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
