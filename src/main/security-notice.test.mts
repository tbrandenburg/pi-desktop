import { expect, it, vi } from "vitest";
import type { MessageBoxOptions } from "electron";
import { showSecurityNotice } from "./security-notice.mjs";

function prompts(...responses: number[]) {
  const show = vi.fn(async (_options: MessageBoxOptions) => {
    const response = responses.shift();
    if (response === undefined) throw new Error("Unexpected dialog");
    return { response, checkboxChecked: false };
  });
  const open = vi.fn(async (_url: string) => {});
  return { show, open };
}

it("uses the configured name and continues only for this launch", async () => {
  const { show, open } = prompts(0);
  expect(await showSecurityNotice("Custom Agent", show, open)).toBe("continue");
  expect(show).toHaveBeenCalledOnce();
  expect(show).toHaveBeenCalledWith(expect.objectContaining({
    title: "Custom Agent — Agent security",
    message: "The agent in Custom Agent may access files outside your workspace.",
    detail: expect.stringContaining("Selecting a workspace does not restrict filesystem access."),
    buttons: ["Continue", "Don't show again…", "Pi security guide", "Quit"],
    defaultId: 3, cancelId: 3, noLink: true, type: "warning",
  }));
  expect(open).not.toHaveBeenCalled();
});

it("requires a second explicit approval to persist dismissal", async () => {
  const { show, open } = prompts(1, 1);
  expect(await showSecurityNotice("Custom Agent", show, open)).toBe("dismiss");
  expect(show).toHaveBeenCalledTimes(2);
  expect(show).toHaveBeenLastCalledWith(expect.objectContaining({
    title: "Custom Agent — Hide security warning?",
    message: "Permanently hide this startup warning for Custom Agent?",
    detail: expect.stringContaining("Hiding this warning does not change agent permissions or project trust."),
    buttons: ["Back", "I understand — hide warning"],
    defaultId: 0, cancelId: 0, noLink: true, type: "warning",
  }));
});

it("returns to the first warning on back or dismissal of the confirmation", async () => {
  const { show, open } = prompts(1, 0, 0);
  expect(await showSecurityNotice("App", show, open)).toBe("continue");
  expect(show).toHaveBeenCalledTimes(3);
});

it.each([3, -1])("quits rather than bypassing acknowledgment for response %s", async response => {
  const { show, open } = prompts(response);
  expect(await showSecurityNotice("App", show, open)).toBe("quit");
});

it("opens only the upstream security guide and returns to the warning", async () => {
  const { show, open } = prompts(2, 0);
  expect(await showSecurityNotice("App", show, open)).toBe("continue");
  expect(open).toHaveBeenCalledExactlyOnceWith("https://github.com/earendil-works/pi/blob/v1.10.0/packages/coding-agent/docs/security.md");
  expect(show).toHaveBeenCalledTimes(2);
});

it("still requires acknowledgment if the browser cannot be opened", async () => {
  const { show, open } = prompts(2, 3);
  const error = new Error("No browser");
  open.mockRejectedValueOnce(error);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    expect(await showSecurityNotice("App", show, open)).toBe("quit");
    expect(warn).toHaveBeenCalledWith("Could not open Pi security guide", error);
    expect(show).toHaveBeenCalledTimes(2);
  } finally { warn.mockRestore(); }
});

it("states that app-initiated MCP tool calls bypass Pi hooks only when that opt-in is on", async () => {
  const off = prompts(0), on = prompts(0);
  await showSecurityNotice("App", off.show, off.open);
  await showSecurityNotice("App", on.show, on.open, true);
  expect(off.show.mock.calls[0][0].detail).not.toMatch(/MCP app/);
  expect(on.show.mock.calls[0][0].detail).toMatch(/MCP app tool calls are enabled.*bypass Pi's tool_call hooks, permission extensions and approvals/);
});
