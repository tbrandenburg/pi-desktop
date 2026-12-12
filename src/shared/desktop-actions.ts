export type ActionLocation = "sidebar" | "composer" | "header" | "footer";
export type WidgetLocation = "sidebar" | "composer";
export type DesktopNotice = { message: string; type: "info" | "warning" | "error" };
export type DesktopActions = {
  threadId: string | null;
  revision: number;
  items: { label: string; command: string; location: ActionLocation; enabled: boolean }[];
  statuses: { id: string; text: string }[];
  widgets: { id: string; title: string; lines: string[]; location: WidgetLocation }[];
};
export type DesktopActionRequest = { threadId: string; revision: number; command: string; location: ActionLocation };
export type DesktopActionBridge = {
  setMenuThread(threadId: string | null): Promise<DesktopActions>;
  onDesktopActions(listener: (actions: DesktopActions) => void): () => void;
  runExtensionAction(request: DesktopActionRequest): Promise<void>;
};
