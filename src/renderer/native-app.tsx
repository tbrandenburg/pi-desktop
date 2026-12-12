import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { NativeApp, NativeAppFrame } from "../shared/native-apps.js";
import { createGuestHost } from "./app-guest";
import { createFrameTransport } from "./app-frame-transport";

export function NativeAppView({ threadId, app }: { threadId: string; app: NativeApp }) {
  const [info, setInfo] = useState<NativeAppFrame>();
  const [height, setHeight] = useState(280);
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
      theme: document.documentElement.classList.contains("dark") ? "dark" : "light",
      hasTools: info.hasTools,
      transport: createFrameTransport(target),
      callTool: (name, args) => window.pi.callNativeAppTool(threadId, info.url, name, args),
      resize: setHeight,
    });
    // Listen before loading the guest; the SDK owns handshake and teardown.
    void host.ready.then(() => { if (active) element.src = info.url; }).catch(() => {
      if (active) { setFailed(true); void window.pi.releaseNativeApp(threadId, info.url).catch(() => {}); }
    });
    return () => { active = false; void host.close().catch(() => {}); };
  }, [info, threadId]);
  return <section aria-label={app.title} className="mt-2 min-w-0 border-t pt-2">
    <div className="mb-1 truncate text-xs font-medium">{app.title}</div>
    {failed ? <p role="note">Application unavailable.</p> : info &&
      <iframe ref={frame} data-slot="native-app-frame" title={app.title} sandbox="allow-scripts"
        referrerPolicy="no-referrer" className="w-full rounded-md border" style={{ height }} />}
  </section>;
}
