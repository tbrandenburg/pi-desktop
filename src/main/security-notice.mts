import type { MessageBoxOptions, MessageBoxReturnValue } from "electron";

export const piSecurityGuide = "https://github.com/earendil-works/pi/blob/v1.10.0/packages/coding-agent/docs/security.md";
export const piSettingsGuide = "https://github.com/earendil-works/pi/blob/v1.10.0/packages/coding-agent/docs/settings.md";
export const piIsolationGuide = "https://github.com/earendil-works/pi/blob/v1.10.0/packages/coding-agent/docs/containerization.md";

export const appToolCallsWarning = "\n\nExperimental MCP app tool calls are enabled: tool calls started by an MCP app are sent straight to its MCP server and bypass Pi's tool_call hooks, permission extensions and approvals.";

export async function showSecurityNotice(
  name: string,
  show: (options: MessageBoxOptions) => Promise<MessageBoxReturnValue>,
  open: (url: string) => Promise<void>,
  appToolCalls = false,
): Promise<"continue" | "dismiss" | "quit"> {
  for (;;) {
    const { response } = await show({
      type: "warning", title: name + " — Agent security",
      message: "The agent in " + name + " may access files outside your workspace.",
      detail: "Selecting a workspace does not restrict filesystem access. The agent may read or modify files and run commands with your operating-system permissions, depending on your Pi configuration. Configure appropriate tools, permission extensions or isolation in your active Pi profile (normally ~/.pi/agent). Project trust is not a filesystem sandbox." + (appToolCalls ? appToolCallsWarning : ""),
      buttons: ["Continue", "Don't show again…", "Pi security guide", "Quit"],
      defaultId: 3, cancelId: 3, noLink: true,
    });
    if (response === 0) return "continue";
    if (response === 2) {
      await open(piSecurityGuide).catch(error => console.warn("Could not open Pi security guide", error));
      continue;
    }
    if (response !== 1) return "quit";
    const confirmation = await show({
      type: "warning", title: name + " — Hide security warning?",
      message: "Permanently hide this startup warning for " + name + "?",
      detail: "I understand that the agent may access files outside my workspace and that I must configure appropriate permissions and isolation in Pi. Hiding this warning does not change agent permissions or project trust.",
      buttons: ["Back", "I understand — hide warning"],
      defaultId: 0, cancelId: 0, noLink: true,
    });
    if (confirmation.response === 1) return "dismiss";
  }
}
