import { useLayoutEffect, useRef, useState } from "react";
import { createGuestHost } from "./app-guest";
import { createFrameTransport } from "./app-frame-transport";
import { readGuestAppearance, themeChanged } from "./desktop-theme";

type HostOptions = Pick<Parameters<typeof createGuestHost>[0], "hasTools" | "callTool">;

/** One opaque-origin guest frame using the official AppBridge host. The caller owns authorization and the document lease. */
export function GuestFrame({ url, title, slot, className, initialHeight, maxHeight, hasTools, callTool, onFail }: HostOptions & {
  url: string; title: string; slot: string; className: string; initialHeight: number; maxHeight?: string; onFail(): void;
}) {
  const [height, setHeight] = useState(initialHeight);
  const frame = useRef<HTMLIFrameElement>(null);
  useLayoutEffect(() => {
    const element = frame.current;
    const target = element?.contentWindow;
    if (!element || !target) return;
    let active = true;
    const host = createGuestHost({
      ...readGuestAppearance(),
      theme: document.documentElement.classList.contains("dark") ? "dark" : "light",
      hasTools,
      transport: createFrameTransport(target),
      callTool,
      resize: setHeight,
    });
    const root = document.documentElement;
    const updateAppearance = () => host.setAppearance(readGuestAppearance());
    root.addEventListener(themeChanged, updateAppearance);
    // Listen before loading the guest; the SDK owns handshake and teardown.
    void host.ready.then(() => { if (active) element.src = url; }).catch(() => { if (active) onFail(); });
    return () => { active = false; root.removeEventListener(themeChanged, updateAppearance); void host.close().catch(() => {}); };
  }, [url, hasTools, callTool, onFail]);
  return <iframe ref={frame} data-slot={slot} title={title} sandbox="allow-scripts"
    referrerPolicy="no-referrer" className={className} style={{ height, ...(maxHeight ? { maxHeight } : {}) }} />;
}
