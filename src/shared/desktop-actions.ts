export type ActionLocation = "sidebar" | "composer" | "header" | "footer";
export type WidgetLocation = "sidebar" | "composer";
export type WidgetAction = { label: string; command: string };
export type DesktopWidget = { id: string; title: string; lines: string[]; location: WidgetLocation; collapsible?: boolean; actions?: (WidgetAction & { enabled: boolean })[] };
export type DesktopPrompt = { id: string; label: string; text: string };
export type DesktopNotice = { message: string; type: "info" | "warning" | "error" };
export type DesktopActions = {
  threadId: string | null;
  revision: number;
  items: { label: string; command: string; location: ActionLocation; enabled: boolean }[];
  statuses: { id: string; text: string }[];
  widgets: DesktopWidget[];
  prompts: DesktopPrompt[];
};
export type DesktopActionRequest = { threadId: string; revision: number; command: string; location: ActionLocation; widgetId?: string };
export type DesktopActionBridge = {
  setMenuThread(threadId: string | null): Promise<DesktopActions>;
  onDesktopActions(listener: (actions: DesktopActions) => void): () => void;
  runExtensionAction(request: DesktopActionRequest): Promise<void>;
};
