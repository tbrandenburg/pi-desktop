import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { blobId, checkLocal, checkTree } from "./assistant-ui-drift.mjs";

const path = "src/renderer/upstream/thread.tsx";
const bytes = Buffer.from("hello\n");
// Known Git hash-object result, not a digest produced by the checker under test.
const blob = "ce013625030ba8dba906f756967f9e9ca394464a";
let root;
let manifest;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "aui-drift-"));
  mkdirSync(join(root, "src/renderer/upstream"), { recursive: true });
  writeFileSync(join(root, path), bytes);
  writeFileSync(join(root, "package.json"), JSON.stringify({ dependencies: {
    "@assistant-ui/react": "0.15.38", "@assistant-ui/react-pi": "0.0.35",
  }}));
  manifest = { upstream: { repository: "assistant-ui/assistant-ui", commit: "a".repeat(40), packageCommit: "b".repeat(40),
    reactTag: "@assistant-ui/react@0.15.38", packageTag: "@assistant-ui/react-pi@0.0.35" },
    files: [{ path, upstreamPath: "thread.tsx", upstreamBlob: blob, approvedPatches: [] }] };
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("assistant-ui source drift", () => {
  it("accepts exact source and rejects edits including formatting changes", () => {
    expect(blobId(bytes)).toBe(blob);
    expect(() => checkLocal(root, manifest)).not.toThrow();
    writeFileSync(join(root, path), "hello \n");
    expect(() => checkLocal(root, manifest)).toThrow(/Unexpected copied-source drift/);
  });
  it("rejects incomplete inventories and silent local patches", () => {
    writeFileSync(join(root, "src/renderer/upstream/extra.ts"), "extra");
    expect(() => checkLocal(root, manifest)).toThrow(/Untracked copied source/);
    manifest.files[0].approvedPatches = [{ name: "workaround" }];
    expect(() => checkLocal(root, manifest)).toThrow(/Local upstream patches/);
  });
  it("requires a separately pinned Pi release commit", () => {
    delete manifest.upstream.packageCommit;
    expect(() => checkLocal(root, manifest)).toThrow();
  });
  it("rejects package tag mismatch and changed or missing upstream paths", () => {
    manifest.upstream.reactTag = "@assistant-ui/react@0.15.37";
    expect(() => checkLocal(root, manifest)).toThrow(/Update the source baseline/);
    expect(() => checkTree(manifest, new Map([["thread.tsx", blob]]), "latest")).not.toThrow();
    expect(() => checkTree(manifest, new Map([["thread.tsx", "b".repeat(40)]]), "latest")).toThrow(/upstream drift/);
    expect(() => checkTree(manifest, new Map(), "latest")).toThrow(/missing/);
  });
});
