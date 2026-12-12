import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { NativeApp, NativeAppFrame } from "../shared/native-apps.js";
import { createGuestHost } from "./app-guest";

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
    if (!info) return;
    let active = true;
    const handle = createGuestHost({
      theme: document.documentElement.classList.contains("dark") ? "dark" : "light",
      hasTools: info.hasTools,
      post: message => { if (active) frame.current?.contentWindow?.postMessage(message, "*"); },
      callTool: (name, args) => window.pi.callNativeAppTool(threadId, info.url, name, args),
      resize: setHeight,
    });
    const listen = (event: MessageEvent) => {
      if (event.origin === "null" && event.source !== null && event.source === frame.current?.contentWindow) void handle(event.data);
    };
    window.addEventListener("message", listen);
    return () => { active = false; window.removeEventListener("message", listen); };
  }, [info, threadId]);
  return <section aria-label={app.title} className="mt-2 min-w-0 border-t pt-2">
    <div className="mb-1 truncate text-xs font-medium">{app.title}</div>
    {failed ? <p role="note">Application unavailable.</p> : info &&
      <iframe ref={frame} data-slot="native-app-frame" title={app.title} src={info.url} sandbox="allow-scripts"
        referrerPolicy="no-referrer" className="w-full rounded-md border" style={{ height }} />}
  </section>;
}
