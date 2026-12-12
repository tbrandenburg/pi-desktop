// Standard MCP Apps style keys supported by the desktop's existing theme.
// The first CSS property is the effective value exported to guests; aliases
// keep related native surfaces coherent when a contribution overrides it.
export const themeProperties = {
  "--color-background-primary": ["--background"],
  "--color-background-secondary": ["--card", "--popover"],
  "--color-background-tertiary": ["--muted", "--secondary", "--accent"],
  "--color-background-inverse": ["--primary"],
  "--color-text-primary": ["--foreground", "--card-foreground", "--popover-foreground", "--secondary-foreground", "--accent-foreground"],
  "--color-text-secondary": ["--muted-foreground"],
  "--color-text-inverse": ["--primary-foreground"],
  "--color-text-danger": ["--destructive"],
  "--color-border-primary": ["--border", "--input"],
  "--color-ring-primary": ["--ring"],
  "--font-sans": ["--font-inter"],
  "--font-mono": ["--font-ibm-plex-mono"],
  "--border-radius-lg": ["--radius"],
} as const;
export type ThemeKey = keyof typeof themeProperties;
export type ThemeTokens = Partial<Record<ThemeKey, string>>;
export type DesktopTheme = { id: string; light: ThemeTokens; dark: ThemeTokens };
