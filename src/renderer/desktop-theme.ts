import type { McpUiHostContext } from "@modelcontextprotocol/ext-apps/app-bridge";
import { themeProperties, type DesktopTheme, type ThemeKey } from "../shared/desktop-theme.js";

export type GuestAppearance = Pick<McpUiHostContext, "theme" | "styles">;
export const themeChanged = "pi-desktop:theme-changed";

// Only the mapped properties are owned by this controller. Restore the CSS
// cascade (including trusted build-time branding) whenever the override ends.
export function applyDesktopTheme(theme: DesktopTheme | undefined, dark: boolean, root = document.documentElement) {
  let changed = root.classList.contains("dark") !== dark;
  root.classList.toggle("dark", dark);
  const tokens = dark ? theme?.dark : theme?.light;
  for (const [key, properties] of Object.entries(themeProperties)) {
    const value = tokens?.[key as ThemeKey];
    for (const property of properties) {
      if (root.style.getPropertyValue(property) === (value ?? "")) continue;
      changed = true;
      if (value === undefined) root.style.removeProperty(property);
      else root.style.setProperty(property, value);
    }
  }
  if (changed) root.dispatchEvent(new Event(themeChanged));
}

/** Read the actual resolved desktop values, not another hardcoded palette. */
export function readGuestAppearance(root = document.documentElement): GuestAppearance {
  const css = getComputedStyle(root);
  const variables = Object.fromEntries(Object.entries(themeProperties).map(([key, [property]]) =>
    [key, css.getPropertyValue(property).trim()]));
  // Native Tailwind typography defaults; no separate typography palette.
  variables["--font-text-sm-size"] = css.getPropertyValue("--text-sm").trim() || "0.875rem";
  variables["--font-weight-medium"] = css.getPropertyValue("--font-weight-medium").trim() || "500";
  // Upstream radius-md is derived from radius-lg. Use its same formula.
  variables["--border-radius-md"] = "max(0px, calc(" + variables["--border-radius-lg"] + " - 2px))";
  return {
    theme: root.classList.contains("dark") ? "dark" : "light",
    styles: { variables: variables as NonNullable<NonNullable<McpUiHostContext["styles"]>["variables"]> },
  };
}
