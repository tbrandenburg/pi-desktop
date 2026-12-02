#!/usr/bin/env node
// Pi 1.7.0 ships undici 8.12.4 and brace-expansion 5.0.12 directly,
// and no longer directly depends on glob. Keep the cross-spawn and
// minimatch security overrides. Unlike the pre-1.x workaround, verify
// the real installed graph rather than replacing tarballs or rewriting
// package-lock.json during npm ci. Fail closed if npm does not honor an
// override (see issue #99).
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const lock = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8"));
const agentManifest = join(root, "node_modules", "@earendil-works", "pi-coding-agent", "package.json");
assert.ok(existsSync(agentManifest), "pi-coding-agent is not installed");
const agentRequire = createRequire(agentManifest);

function verify(from, name, minimum) {
  const manifest = from.resolve(name + "/package.json");
  const actual = JSON.parse(readFileSync(manifest, "utf8")).version;
  const key = relative(root, dirname(manifest)).split(sep).join("/");
  assert.equal(actual, lock.packages[key]?.version, "Installed dependency differs from lock: " + name);
  const a = actual.split(".").map(Number);
  const b = minimum.split(".").map(Number);
  assert.ok(a.every(Number.isInteger) && a.length === 3 &&
    (a[0] > b[0] || (a[0] === b[0] && (a[1] > b[1] || (a[1] === b[1] && a[2] >= b[2])))),
    name + " " + actual + " is below security minimum " + minimum);
  return createRequire(manifest);
}

verify(agentRequire, "cross-spawn", "7.1.2");
verify(agentRequire, "undici", "8.12.4");
verify(agentRequire, "brace-expansion", "5.0.12");
const minimatchRequire = verify(agentRequire, "minimatch", "11.0.8");
verify(minimatchRequire, "brace-expansion", "5.0.12");
verify(minimatchRequire, "@isaacs/nonrecursive-glob-match", "1.1.0");
const { minimatch } = agentRequire("minimatch");
assert.equal(minimatch("extensions/pi-llm7/package.json", "extensions/*/package.json"), true);
assert.equal(minimatch("src/main/package.json", "extensions/*/package.json"), false);
console.log("Pi 1.7 dependency security and resolution checks passed.");
