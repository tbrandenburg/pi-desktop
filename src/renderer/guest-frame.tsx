import { useLayoutEffect, useRef, useState } from "react";
import { createGuestHost } from "./app-guest";
import { createFrameTransport, transportLimit } from "./app-frame-transport";
import { readGuestAppearance, themeChanged } from "./desktop-theme";

type HostOptions = Pick<Parameters<typeof createGuestHost>[0], "hasTools" | "callTool" | "maxArgs" | "concurrent" | "onInitialized">;

/** The single sandboxed iframe + official AppBridge host shared by native and MCP apps. */
export function GuestFrame({ url, title, slot, className, initialHeight, maxHeight, onFail, ...host }: HostOptions & {
  url: string; title: string; slot: string; className: string; initialHeight: number; maxHeight?: string; onFail(): void;
}) {
  const [height, setHeight] = useState(initialHeight);
  const frame = useRef<HTMLIFrameElement>(null);
  // Parent callbacks change identity every render; the frame must not remount for them.
  const latest = useRef({ host, onFail });
  latest.current = { host, onFail };
  useLayoutEffect(() => {
    const element = frame.current;
    const target = element?.contentWindow;
    if (!element || !target) return;
    let active = true;
    const guest = createGuestHost({
      ...latest.current.host,
      ...readGuestAppearance(),
      theme: document.documentElement.classList.contains("dark") ? "dark" : "light",
      transport: createFrameTransport(target, window, transportLimit(latest.current.host.maxArgs)),
      resize: setHeight,
    });
    const root = document.documentElement;
    const updateAppearance = () => guest.setAppearance(readGuestAppearance());
    root.addEventListener(themeChanged, updateAppearance);
    // Listen before loading the guest; the SDK owns handshake and teardown.
    void guest.ready.then(() => { if (active) element.src = url; }).catch(() => { if (active) latest.current.onFail(); });
    return () => { active = false; root.removeEventListener(themeChanged, updateAppearance); void guest.close().catch(() => {}); };
  }, [url]);
  return <iframe ref={frame} data-slot={slot} title={title} sandbox="allow-scripts"
    referrerPolicy="no-referrer" className={className} style={{ height, ...(maxHeight ? { maxHeight } : {}) }} />;
}
