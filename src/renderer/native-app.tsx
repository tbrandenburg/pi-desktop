import { useCallback, useEffect, useState } from "react";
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
  // The host callbacks are bound to this exact lease and stable across appearance/size updates.
  const callTool = useCallback((name: string, args: string) => {
    if (!info) return Promise.reject(new Error("Tool not available"));
    return window.pi.callNativeAppTool(threadId, info.url, name, args);
  }, [threadId, info]);
  const onFail = useCallback(() => {
    setFailed(true);
    if (info) void window.pi.releaseNativeApp(threadId, info.url).catch(() => {});
  }, [threadId, info]);
  const sidebar = app.location === "sidebar" || app.location === "right-sidebar";
  return <section aria-label={app.title} data-native-app-id={app.id} className={sidebar ? "mt-2 min-w-0 border-t pt-2" : "min-w-[12rem] flex-1"}>
    <div className="mb-1 truncate text-xs font-medium">{app.title}</div>
    {failed ? <p role="note">Application unavailable.</p> : info &&
      <GuestFrame key={info.url} url={info.url} title={app.title} slot="native-app-frame" className="w-full rounded-md border"
        initialHeight={sidebar ? 280 : 100} maxHeight={sidebar ? undefined : app.location === "composer" ? "calc(20vh - 2rem)" : "calc(15vh - 2rem)"}
        hasTools={info.hasTools} callTool={callTool} onFail={onFail} />}
  </section>;
}
