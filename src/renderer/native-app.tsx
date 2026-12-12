import { useEffect, useState } from "react";
import type { NativeApp, NativeAppFrame } from "../shared/native-apps.js";
import { GuestFrame } from "./guest-frame";

export function NativeAppView({ threadId, app }: { threadId: string; app: NativeApp }) {
  const [info, setInfo] = useState<NativeAppFrame>();
  const [failed, setFailed] = useState(false);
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
  return <section aria-label={app.title} className="mt-2 min-w-0 border-t pt-2">
    <div className="mb-1 truncate text-xs font-medium">{app.title}</div>
    {failed ? <p role="note">Application unavailable.</p> : info &&
      <GuestFrame url={info.url} title={app.title} slot="native-app-frame" className="w-full rounded-md border"
        initialHeight={280} hasTools={info.hasTools} callTool={(name, args) => window.pi.callNativeAppTool(threadId, info.url, name, args)}
        onFail={() => { setFailed(true); void window.pi.releaseNativeApp(threadId, info.url).catch(() => {}); }} />}
  </section>;
}
