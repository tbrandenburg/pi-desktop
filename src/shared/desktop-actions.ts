export type ActionLocation = "sidebar" | "composer";
export type DesktopActions = {
  threadId: string | null;
  revision: number;
  items: { label: string; command: string; location: ActionLocation; enabled: boolean }[];
};
export type DesktopActionRequest = { threadId: string; revision: number; command: string; location: ActionLocation };
export type DesktopActionBridge = {
  setMenuThread(threadId: string | null): Promise<DesktopActions>;
  onDesktopActions(listener: (actions: DesktopActions) => void): () => void;
  runExtensionAction(request: DesktopActionRequest): Promise<void>;
};
