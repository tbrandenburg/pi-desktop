import type { WidgetLocation } from "./desktop-actions.js";
export const APP_SCHEME = "pi-desktop-app";
export const APP_DENIED = "Tool not available";
export const MAX_NATIVE_APPS = 8;
export type NativeApp = { id: string; title: string; location: WidgetLocation; version: number };
export type NativeAppFrame = { url: string; hasTools: boolean };
export type NativeAppBridge = {
  openNativeApp(threadId: string, version: number): Promise<NativeAppFrame>;
  callNativeAppTool(threadId: string, url: string, name: string, args: string): Promise<Record<string, unknown>>;
  releaseNativeApp(threadId: string, url: string): Promise<void>;
};
