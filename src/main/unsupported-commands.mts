import { AsyncLocalStorage } from "node:async_hooks";
import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";

// Pi 1.7 does not export its TUI-only command list through the SDK.
// Keep this fallback aligned with the pinned SDK's docs/slash-commands.md.
const unsupported = new Set([
  "settings", "model", "thinking", "scoped-models", "login", "logout", "llama",
  "new", "resume", "name", "session", "tree", "fork", "clone", "compact", "import",
  "copy", "export", "share", "bug", "trust", "mcp", "hotkeys", "changelog",
  "reload", "quit", "exit",
]);

// Pi consumes input before model invocation, but the adapter optimistically
// starts a run. Return the notice at the IPC boundary as a local rejection.
// Async-local state associates it with the originating send, including queues.
const inputNotice = new AsyncLocalStorage<{ message?: string }>();

export async function withCommandNotice<T>(operation: () => Promise<T>): Promise<T> {
  const notice: { message?: string } = {};
  const result = await inputNotice.run(notice, operation);
  if (notice.message) throw new Error(notice.message);
  return result;
}

export const guardUnsupportedCommands: ExtensionFactory = (pi) => {
  pi.on("input", (event) => {
    const notice = inputNotice.getStore();
    if (!notice || event.source === "extension") return;
    const command = /^\/([a-z][a-z-]*)(?:[ \t]+[^\r\n]*)?$/.exec(event.text.trimEnd())?.[1];
    if (!command || !unsupported.has(command)) return;
    // Pi dispatches extension commands before input hooks and expands prompt
    // templates afterwards. Let the native session's commands take precedence.
    if (pi.getCommands().some(item => item.name === command)) return;
    notice.message = command === "reload" ? "Restart pi-desktop to reload agent resources."
      : command === "quit" || command === "exit" ? "Close pi-desktop to exit."
      : "/" + command + " is not supported in pi-desktop.";
    return { action: "handled" };
  });
};
