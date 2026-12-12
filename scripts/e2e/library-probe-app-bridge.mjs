import "./library-probe-zod.mjs";
import { AppBridge, PostMessageTransport } from "@modelcontextprotocol/ext-apps/app-bridge";

// The official bridge does not replace the independently served guest document.
export function mount(container, options) {
  const iframe = document.createElement("iframe");
  iframe.setAttribute("sandbox", "allow-scripts");
  iframe.referrerPolicy = "no-referrer";
  iframe.title = "AppBridge comparison";
  iframe.style.cssText = "width:100%;height:370px;border:0";
  container.append(iframe);
  const bridge = new AppBridge(null, { name: "pi-desktop comparison", version: "1" },
    { serverTools: {} }, { hostContext: { theme: "dark", platform: "desktop", displayMode: "inline", availableDisplayModes: ["inline"] } });
  bridge.onerror = error => options.report("AppBridge: " + String(error.message ?? error));
  let initialized = false;
  bridge.oninitialized = () => { initialized = true; options.report("AppBridge initialized"); };
  bridge.oncalltool = ({ name, arguments: args }) => {
    if (!initialized) throw Error("Tool not available");
    return options.callTool(name, args ?? {});
  };
  bridge.onsizechange = ({ height }) => {
    if (Number.isFinite(height)) iframe.style.height = Math.min(800, Math.max(40, height)) + "px";
  };
  const ready = bridge.connect(new PostMessageTransport(iframe.contentWindow, iframe.contentWindow)).then(() => { iframe.src = options.url; });
  return { ready, dispose: () => { initialized = false; void bridge.close().catch(() => {}); iframe.remove(); } };
}
