import { expect, it } from "vitest";
import { changeTheme } from "./desktop-theme.mjs";
const theme = { id: "brand", light: { "--color-background-primary": "#fff", "--font-sans": "Arial, sans-serif", "--border-radius-lg": "8px" }, dark: { "--color-background-primary": "#182132" } };
it("accepts bounded standard tokens, replaces only the same ID and removes explicitly", () => {
  const active = changeTheme(undefined, theme);
  expect(active).toEqual(theme);
  expect(changeTheme(active, { ...theme, id: "other" })).toBe(active);
  expect(changeTheme(active, { id: "other", remove: true })).toBe(active);
  expect(changeTheme(active, { ...theme, dark: {} })?.dark).toEqual({});
  expect(changeTheme(active, { id: "brand", remove: true })).toBeUndefined();
});
it("rejects arbitrary CSS, unknown tokens, URLs and attempts to control appearance", () => {
  const active = changeTheme(undefined, theme);
  for (const raw of [
    { ...theme, id: "live-ui:brand" },
    { ...theme, dark: { "--color-background-primary": "url(https://example.invalid)" } },
    { ...theme, dark: { "--color-background-primary": "#fff; display:none" } },
    { ...theme, dark: { "--desktop-sidebar-width": "0px" } },
    { ...theme, dark: { "--font-sans": "x".repeat(129) } },
    { ...theme, dark: { "--font-sans": "url(data:font/woff2)" } },
    { ...theme, dark: { "--border-radius-lg": "999px" } },
    { ...theme, dark: { "--border-radius-lg": "-1px" } },
    { ...theme, dark: { "--color-text-primary": "transparent" } },
    { ...theme, appearance: "dark" },
    { ...theme, css: "body { display:none }" },
    { ...theme, light: null },
  ]) {
    expect(changeTheme(undefined, raw)).toBeUndefined();
    expect(changeTheme(active, raw)).toBe(active);
  }
});
