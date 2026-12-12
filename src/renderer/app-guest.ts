import "./app-bridge-config";
import { AppBridge } from "@modelcontextprotocol/ext-apps/app-bridge";
import { CallToolResultSchema } from "@modelcontextprotocol/core";
import { APP_DENIED } from "../shared/native-apps.js";
import type { FrameTransport } from "./app-frame-transport";

const failure = (message: string, code: number) => Object.assign(new Error(message), { code });

/** Official MCP Apps protocol, restricted to explicitly authorized host callbacks. */
export function createGuestHost(options: {
  theme: "light" | "dark";
  hasTools: boolean;
  transport: FrameTransport;
  callTool(name: string, args: string): Promise<Record<string, unknown>>;
  resize(height: number): void;
  /** Guest argument size cap in bytes (default 16 KiB). */
  maxArgs?: number;
  /** Concurrent guest calls allowed (default 1). */
  concurrent?: number;
  /** Runs once after the guest completes the official handshake. */
  onInitialized?(bridge: AppBridge): void;
}) {
  const bridge = new AppBridge(null, { name: "pi-desktop", version: "1" },
    options.hasTools ? { serverTools: {} } : {},
    { hostContext: { theme: options.theme, platform: "desktop", displayMode: "inline", availableDisplayModes: ["inline"] } });
  let initialized = false, announced = false, pending = 0, active = true;
  bridge.oninitialized = () => { initialized = !!bridge.getAppVersion();
    if (active && initialized && !announced) { announced = true; options.onInitialized?.(bridge); }
  };
  bridge.onsizechange = ({ height }) => {
    if (active && initialized && typeof height === "number" && Number.isFinite(height))
      options.resize(Math.min(800, Math.max(40, height)));
  };
  if (options.hasTools) bridge.oncalltool = async ({ name, arguments: args }) => {
    if (!active || !initialized || pending >= (options.concurrent ?? 1)) throw failure(APP_DENIED, -32001);
    const encoded = JSON.stringify(args ?? {});
    if (!name || name.length > 128 || encoded.length > (options.maxArgs ?? 16384)) throw failure("Invalid arguments", -32602);
    pending++;
    try {
      const result = await options.callTool(name, encoded);
      if (!active) throw failure(APP_DENIED, -32001);
      return CallToolResultSchema.parse(result);
    } catch (error) {
      const denied = String(error).includes(APP_DENIED);
      throw failure(denied ? APP_DENIED : "Request failed", denied ? -32001 : -32000);
    } finally { pending--; }
  };
  const ready = bridge.connect(options.transport);
  return { ready, close: async () => { active = false; initialized = false; await ready.catch(() => {}); await bridge.close(); } };
}
