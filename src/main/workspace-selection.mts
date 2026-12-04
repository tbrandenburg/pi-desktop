import { realpath, stat } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";

export async function canonicalDirectory(path: string | undefined): Promise<string | undefined> {
  if (!path) return undefined;
  try {
    const canonical = await realpath(resolve(path));
    return (await stat(canonical)).isDirectory() ? canonical : undefined;
  } catch {
    return undefined;
  }
}

export async function selectWorkspace(
  argument: string | undefined,
  remembered: string | undefined,
  pick: () => Promise<string | undefined>,
): Promise<string | undefined> {
  return await canonicalDirectory(argument)
    ?? await canonicalDirectory(remembered && isAbsolute(remembered) ? remembered : undefined)
    ?? await canonicalDirectory(await pick());
}
