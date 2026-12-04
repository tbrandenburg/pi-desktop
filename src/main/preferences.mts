import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

const theme = z.enum(["system", "light", "dark"]);
const schema = z.object({
  lastWorkspace: z.string().min(1).optional(),
  theme: theme.optional().catch(undefined),
  dismissSecurityNotice: z.boolean().optional().catch(undefined),
});
export type Theme = z.infer<typeof theme>;
export type Preferences = z.infer<typeof schema>;

export function readPreferences(userData: string): Preferences {
  try {
    return schema.parse(JSON.parse(readFileSync(join(userData, "preferences.json"), "utf8")));
  } catch {
    // First launch, invalid JSON/schema or inaccessible preferences.
    return {};
  }
}

export function writePreferences(userData: string, preferences: Preferences): void {
  const validated = schema.parse(preferences);
  mkdirSync(userData, { recursive: true });
  const target = join(userData, "preferences.json");
  const temporary = join(userData, "preferences-" + randomUUID() + ".tmp");
  try {
    writeFileSync(temporary, JSON.stringify(validated, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    renameSync(temporary, target);
  } finally {
    rmSync(temporary, { force: true });
  }
}
