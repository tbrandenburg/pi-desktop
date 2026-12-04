import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";

// Pi 1.7 does not export its TUI-only command list through the SDK.
// Keep this fallback aligned with the pinned SDK's docs/slash-commands.md.
const unsupported = new Set([
  "settings", "model", "thinking", "scoped-models", "login", "logout", "llama",
  "new", "resume", "name", "session", "tree", "fork", "clone", "compact", "import",
  "copy", "export", "share", "bug", "trust", "mcp", "hotkeys", "changelog",
  "reload", "quit", "exit",
]);

export const guardUnsupportedCommands: ExtensionFactory = (pi) => {
  pi.on("input", async (event, ctx) => {
    if (event.source === "extension") return;
    const command = /^\/([a-z][a-z-]*)(?:[ \t]+[^\r\n]*)?$/.exec(event.text.trimEnd())?.[1];
    if (!command || !unsupported.has(command)) return;
    // Pi dispatches extension commands before input hooks and expands prompt
    // templates afterwards. Let the native session's commands take precedence.
    if (pi.getCommands().some(item => item.name === command)) return;
    const notice = command === "reload" ? "Restart pi-desktop to reload agent resources."
      : command === "quit" || command === "exit" ? "Close pi-desktop to exit."
      : "/" + command + " is not supported in pi-desktop.";
    // The pinned adapter does not forward notify(). Reuse its existing
    // free-standing host UI with a single acknowledgment, not a model turn.
    await ctx.ui.select(notice, ["OK"]);
    return { action: "handled" };
  });
};
