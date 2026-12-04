import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { selectWorkspace } from "./workspace-selection.mjs";

let root: string;
let explicit: string;
let remembered: string;
let picked: string;
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "pi-desktop-selection-")));
  explicit = join(root, "explicit");
  remembered = join(root, "remembered å workspace");
  picked = join(root, "picked");
  await Promise.all([explicit, remembered, picked].map(path => mkdir(path)));
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

it("prefers an explicit directory over a remembered one without prompting", async () => {
  const pick = vi.fn(async () => picked);
  expect(await selectWorkspace(explicit, remembered, pick)).toBe(explicit);
  expect(pick).not.toHaveBeenCalled();
});

it("restores a remembered directory without prompting, including after an invalid CLI argument", async () => {
  const pick = vi.fn(async () => picked);
  expect(await selectWorkspace(undefined, remembered, pick)).toBe(remembered);
  expect(await selectWorkspace(join(root, "missing"), remembered, pick)).toBe(remembered);
  expect(pick).not.toHaveBeenCalled();
});

it("prompts on first launch or when the remembered directory has disappeared", async () => {
  const pick = vi.fn(async () => picked);
  expect(await selectWorkspace(undefined, undefined, pick)).toBe(picked);
  await rm(remembered, { recursive: true });
  expect(await selectWorkspace(undefined, remembered, pick)).toBe(picked);
  expect(pick).toHaveBeenCalledTimes(2);
});

it("rejects files and relative remembered paths, and handles cancellation", async () => {
  const file = join(root, "file");
  await writeFile(file, "");
  const cancel = vi.fn(async () => undefined);
  expect(await selectWorkspace(file, file, cancel)).toBeUndefined();
  expect(await selectWorkspace(undefined, ".", cancel)).toBeUndefined();
  expect(cancel).toHaveBeenCalledTimes(2);
  expect(await selectWorkspace(undefined, undefined, async () => file)).toBeUndefined();
});
