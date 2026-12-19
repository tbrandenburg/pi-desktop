import { z } from "zod";
import { themeProperties, type DesktopTheme, type ThemeTokens } from "../shared/desktop-theme.js";

const key = z.enum(Object.keys(themeProperties) as [keyof ThemeTokens, ... (keyof ThemeTokens)[]]);
const tokens = z.partialRecord(key, z.string().max(128)).superRefine((values, ctx) => {
  for (const [name, value] of Object.entries(values)) {
    const valid = name.startsWith("--color-") ? /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value)
      : name.startsWith("--font-") ? /^[a-zA-Z0-9 ,'"_-]+$/.test(value) && /[a-zA-Z]/.test(value)
      : /^(?:[0-9]|[12][0-9]|3[0-2])px$/.test(value);
    if (!valid) ctx.addIssue({ code: "custom", path: [name], message: "Invalid theme token" });
  }
});
const id = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/);
const contribution = z.union([
  z.object({ id, light: tokens, dark: tokens }).strict(),
  z.object({ id, remove: z.literal(true) }).strict(),
]);

/** One theme per live session; no arbitrary CSS, selectors, URLs or appearance override. */
export function changeTheme(current: DesktopTheme | undefined, raw: unknown): DesktopTheme | undefined {
  const parsed = contribution.safeParse(raw);
  if (!parsed.success || parsed.data.id.startsWith("live-ui:")) return current;
  const next = parsed.data;
  if (current && current.id !== next.id) return current;
  return "remove" in next ? undefined : next;
}
