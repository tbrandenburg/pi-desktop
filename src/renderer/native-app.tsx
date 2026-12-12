import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { NativeApp, NativeAppFrame } from "../shared/native-apps.js";
import { createGuestHost } from "./app-guest";
import { createFrameTransport } from "./app-frame-transport";
import { readGuestAppearance, themeChanged } from "./desktop-theme";

export function NativeAppView({ threadId, app }: { threadId: string; app: NativeApp }) {
  const [info, setInfo] = useState<NativeAppFrame>();
  const sidebar = app.location === "sidebar" || app.location === "right-sidebar";
  const [height, setHeight] = useState(sidebar ? 280 : 100);
  const [failed, setFailed] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    let active = true;
    let url: string | undefined;
    void window.pi.openNativeApp(threadId, app.version).then(value => {
      if (!active) return void window.pi.releaseNativeApp(threadId, value.url).catch(() => {});
      url = value.url;
      setInfo(value);
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; if (url) void window.pi.releaseNativeApp(threadId, url).catch(() => {}); };
  }, [threadId, app.version]);
  useLayoutEffect(() => {
    const element = frame.current;
    const target = element?.contentWindow;
    if (!info || !element || !target) return;
    let active = true;
    const host = createGuestHost({
      ...readGuestAppearance(),
      theme: document.documentElement.classList.contains("dark") ? "dark" : "light",
      hasTools: info.hasTools,
      transport: createFrameTransport(target),
      callTool: (name, args) => window.pi.callNativeAppTool(threadId, info.url, name, args),
      resize: setHeight,
    });
    const root = document.documentElement;
    const updateAppearance = () => host.setAppearance(readGuestAppearance());
    root.addEventListener(themeChanged, updateAppearance);
    // Listen before loading the guest; the SDK owns handshake and teardown.
    void host.ready.then(() => { if (active) element.src = info.url; }).catch(() => {
      if (active) { setFailed(true); void window.pi.releaseNativeApp(threadId, info.url).catch(() => {}); }
    });
    return () => { active = false; root.removeEventListener(themeChanged, updateAppearance); void host.close().catch(() => {}); };
  }, [info, threadId]);
  return <section aria-label={app.title} data-native-app-id={app.id} className={sidebar ? "mt-2 min-w-0 border-t pt-2" : "min-w-[12rem] flex-1"}>
    <div className="mb-1 truncate text-xs font-medium">{app.title}</div>
    {failed ? <p role="note">Application unavailable.</p> : info &&
      <iframe ref={frame} data-slot="native-app-frame" title={app.title} sandbox="allow-scripts"
        referrerPolicy="no-referrer" className="w-full rounded-md border" style={{ height, ...(sidebar ? {} : { maxHeight: app.location === "composer" ? "calc(20vh - 2rem)" : "calc(15vh - 2rem)" }) }} />}
  </section>;
}
