#!/usr/bin/env node
// Directly replaces known-vulnerable transitive dependencies nested
// under @earendil-works/pi-coding-agent's own private node_modules with
// their real, patched npm content.
//
// Why this exists (see tracking issue for full detail):
// - pi-coding-agent@0.83.0 hard-pins an exact, pre-patch `undici@8.5.0`
//   (GHSA-8xcm-r25x-g524 and 4 related high-severity advisories) as a
//   direct dependency, and its own `minimatch` resolves an unpatched
//   `brace-expansion@5.0.7` (GHSA-mh99-v99m-4gvg / GHSA-rgw5-rvv9-x895).
// - npm's own `overrides` mechanism -- the documented, correct way to force
//   a patched version onto a nested dependency -- does not materialize on
//   disk for this specific nested pair (reproducible npm 11.6.2 arborist
//   bug: package-lock.json / `npm explain` both report the override as
//   applied, but the real on-disk files under
//   node_modules/@earendil-works/pi-coding-agent/node_modules/{undici,
//   brace-expansion} remain unchanged). A root-level (non-scoped) override
//   *does* materialize, but that patches the copy jsdom resolves to
//   instead (via plain Node module resolution, since jsdom has no private
//   nested copy of its own) -- breaking jsdom's own internal
//   `jsdom-dispatcher.js`, which requires two files undici removed
//   starting at the first patched release (8.9.0), without fixing the
//   actual nested copy pi-coding-agent runs against or that `npm audit`
//   flags.
// - This script sidesteps both problems: it leaves the root-level/jsdom
//   undici resolution completely untouched (natural, safe 7.x resolution,
//   unaffected by these CVEs, no override needed), and instead fetches the
//   real patched tarballs directly from the npm registry and replaces the
//   specific nested vulnerable copies in place -- the exact files
//   pi-coding-agent's own `require()` calls resolve to at runtime, and the
//   exact files `npm audit` reports as vulnerable.
//
// Idempotent: safe to run on every `npm install` (wired via postinstall).
// No-ops quietly if the nested package isn't present at the expected path.
// Also rewrites the corresponding package-lock.json entries (version,
// resolved URL, integrity) to match the real patched tarball -- `npm audit`
// reads package-lock.json's recorded metadata, not actual node_modules
// content, so patching files on disk alone would leave `npm audit` still
// reporting the old vulnerable versions even though the real code is safe.
//
// November 2026 audit refresh: pi-coding-agent@0.84.1 still pins undici
// 8.9.0. The scoped override records the desired resolution, while this
// fallback keeps the installed nested copy aligned with the lockfile if
// npm's nested override fails to materialize. The November audit also
// requires brace-expansion >=5.0.12. Leave jsdom's undici alone.
//
// December 2026 audit refresh: pi-coding-agent@0.84.1 also pins
// cross-spawn@7.0.6 (GHSA-ghv9-86vm-4v8m). Use 7.1.2, which includes
// the follow-up Windows security and compatibility fixes, and retain the
// scoped override plus the existing nested-install fallback.
//
// See tracking issue: https://github.com/tbrandenburg/pi-desktop/issues/99
// Remove this once @earendil-works/pi-coding-agent publishes a release with
// undici/minimatch/cross-spawn bumped past these versions.
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import assert from "node:assert/strict";

// On Windows, `npm` resolves to the `npm.cmd` shim. Node's own docs are
// explicit that spawning a `.cmd`/`.bat` file requires `shell: true` --
// naming the file as `npm.cmd` alone still throws `EINVAL`, since Windows
// itself refuses to CreateProcess a `.cmd` without a shell to interpret it
// (see https://nodejs.org/api/child_process.html#spawning-bat-and-cmd-files-on-windows).
// `shell: true` normally reintroduces a shell-injection surface, but every
// call site below only ever passes hardcoded, non-user-controlled argument
// strings (fixed package specs like `undici@8.9.0`), so there is no
// injectable input here -- safe to enable only on the one platform that
// requires it.
const npmBin = process.platform === "win32" ? "npm.cmd" : "npm";
const npmSpawnOpts = process.platform === "win32" ? { shell: true } : {};
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  cpSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(scriptDir, "..");
const lockPath = join(repoRoot, "package-lock.json");

const patches = [
  {
    nestedPath: join(
      repoRoot,
      "node_modules",
      "@earendil-works",
      "pi-coding-agent",
      "node_modules",
      "undici",
    ),
    lockKey:
      "node_modules/@earendil-works/pi-coding-agent/node_modules/undici",
    name: "undici",
    version: "8.12.2",
  },
  {
    nestedPath: join(
      repoRoot,
      "node_modules",
      "@earendil-works",
      "pi-coding-agent",
      "node_modules",
      "brace-expansion",
    ),
    lockKey:
      "node_modules/@earendil-works/pi-coding-agent/node_modules/brace-expansion",
    name: "brace-expansion",
    version: "5.0.12",
  },
  {
    nestedPath: join(
      repoRoot,
      "node_modules",
      "@earendil-works",
      "pi-coding-agent",
      "node_modules",
      "cross-spawn",
    ),
    lockKey:
      "node_modules/@earendil-works/pi-coding-agent/node_modules/cross-spawn",
    name: "cross-spawn",
    version: "7.1.2",
  },
];

let lockChanged = false;
const lock = existsSync(lockPath) ? JSON.parse(readFileSync(lockPath, "utf8")) : null;

for (const { nestedPath, lockKey, name, version } of patches) {
  const spec = `${name}@${version}`;
  if (!existsSync(nestedPath)) {
    console.log(`patch-nested-pi-coding-agent-deps: ${nestedPath} not found, skipping.`);
    continue;
  }

  const tmpDir = mkdtempSync(join(tmpdir(), "patch-nested-dep-"));
  try {
    execFileSync(npmBin, ["pack", spec, "--silent"], { cwd: tmpDir, stdio: "pipe", ...npmSpawnOpts });
    const tarball = readdirSync(tmpDir).find((f) => f.endsWith(".tgz"));
    if (!tarball) {
      throw new Error(`npm pack ${spec} produced no tarball`);
    }
    execFileSync("tar", ["xzf", tarball], { cwd: tmpDir, stdio: "pipe" });

    rmSync(nestedPath, { recursive: true, force: true });
    cpSync(join(tmpDir, "package"), nestedPath, { recursive: true });
    console.log(`patch-nested-pi-coding-agent-deps: replaced ${nestedPath} with real ${spec}`);

    if (lock?.packages?.[lockKey]) {
      const dist = JSON.parse(
        execFileSync(npmBin, ["view", spec, "dist", "--json"], { encoding: "utf8", ...npmSpawnOpts }),
      );
      const entry = lock.packages[lockKey];
      if (entry.version !== version) {
        entry.version = version;
        entry.resolved = dist.tarball;
        entry.integrity = dist.integrity;
        lockChanged = true;
        console.log(`patch-nested-pi-coding-agent-deps: updated lockfile entry for ${lockKey}`);
      }
    }
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

if (lockChanged && lock) {
  writeFileSync(lockPath, `${JSON.stringify(lock, null, 2)}\n`);
  console.log("patch-nested-pi-coding-agent-deps: package-lock.json updated.");
}

// Unlike the older same-major tarball patches above, the glob/minimatch
// security upgrades change the dependency graph. Never replace those
// packages in place: npm must materialize the complete new graph.
const agentManifest = join(repoRoot, "node_modules", "@earendil-works", "pi-coding-agent", "package.json");
if (existsSync(agentManifest)) {
  const agentRequire = createRequire(agentManifest);
  const scope = "node_modules/@earendil-works/pi-coding-agent/node_modules/";
  function verifyResolvedVersion(from, name, lockKey) {
    const manifest = from.resolve(name + "/package.json");
    const actual = JSON.parse(readFileSync(manifest, "utf8")).version;
    const expected = lock?.packages?.[lockKey]?.version;
    assert.ok(expected, "Missing lockfile entry for " + name);
    assert.equal(actual, expected, "Installed dependency differs from lockfile: " + name);
    return createRequire(manifest);
  }

  const globRequire = verifyResolvedVersion(agentRequire, "glob", scope + "glob");
  const minimatchRequire = verifyResolvedVersion(agentRequire, "minimatch", scope + "minimatch");
  verifyResolvedVersion(globRequire, "minimatch", scope + "minimatch");
  verifyResolvedVersion(globRequire, "path-scurry", scope + "path-scurry");
  verifyResolvedVersion(minimatchRequire, "@isaacs/nonrecursive-glob-match", scope + "@isaacs/nonrecursive-glob-match");
  verifyResolvedVersion(minimatchRequire, "brace-expansion", scope + "brace-expansion");

  // Smoke-test the APIs actually imported by pi-coding-agent's package manager.
  const { globSync } = agentRequire("glob");
  const { minimatch } = agentRequire("minimatch");
  assert.deepEqual(globSync("package.json", { cwd: repoRoot }), ["package.json"]);
  assert.deepEqual(globSync("package.json/__not_a_file__", { cwd: repoRoot }), []);
  assert.equal(minimatch("extensions/pi-llm7/package.json", "extensions/*/package.json"), true);
  assert.equal(minimatch("src/main/package.json", "extensions/*/package.json"), false);
  console.log("patch-nested-pi-coding-agent-deps: verified glob/minimatch dependency graph and API smoke tests.");
}
