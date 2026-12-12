import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const vendor = "src/renderer/upstream";
const source = "https://github.com/assistant-ui/assistant-ui.git";
const version = /^\d+\.\d+\.\d+$/;
const hash = /^[a-f0-9]{40}$/;
const root = fileURLToPath(new URL("../", import.meta.url));

export function blobId(bytes) {
  return createHash("sha1").update("blob " + bytes.length + "\0").update(bytes).digest("hex");
}

export function checkLocal(cwd, manifest) {
  const pkg = JSON.parse(readFileSync(join(cwd, "package.json"), "utf8"));
  const upstream = manifest.upstream;
  assert.equal(upstream.repository, "assistant-ui/assistant-ui");
  assert.match(upstream.commit, hash);
  assert.match(upstream.packageCommit, hash);
  for (const [name, tag] of [["@assistant-ui/react", upstream.reactTag], ["@assistant-ui/react-pi", upstream.packageTag]]) {
    assert.match(pkg.dependencies[name], version, name + " must be exactly pinned");
    assert.equal(tag, name + "@" + pkg.dependencies[name], "Update the source baseline together with " + name);
  }
  assert(Array.isArray(manifest.files) && manifest.files.length > 0, "Empty source inventory");
  const expected = new Set();
  for (const entry of manifest.files) {
    const { path, upstreamPath, upstreamBlob, approvedPatches } = entry;
    assert(path.startsWith(vendor + "/") && !path.includes("\\") && !path.split("/").includes(".."), "Invalid local path: " + path);
    assert(typeof upstreamPath === "string" && upstreamPath.length > 0 && !upstreamPath.startsWith("/") && !upstreamPath.split("/").includes(".."), "Invalid upstream path");
    assert.match(upstreamBlob, hash);
    assert.deepEqual(approvedPatches, [], "Local upstream patches are not permitted: " + path);
    assert(!expected.has(path), "Duplicate inventory entry: " + path);
    expected.add(path);
    const actual = blobId(readFileSync(join(cwd, path)));
    assert.equal(actual, upstreamBlob, "Unexpected copied-source drift: " + path + " (upstream " + upstreamPath + ")");
  }
  function visit(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = join(dir, entry.name);
      const path = relative(cwd, file).split("\\").join("/");
      if (entry.isDirectory()) visit(file);
      else {
        assert(entry.isFile(), "Unexpected non-regular vendor file: " + path);
        if (path !== vendor + "/README.md") assert(expected.delete(path), "Untracked copied source: " + path);
      }
    }
  }
  visit(join(cwd, vendor));
  assert.equal(expected.size, 0, "Missing copied source: " + [...expected].join(", "));
}

export function checkTree(manifest, tree, label) {
  const changed = manifest.files.filter(entry => tree.get(entry.upstreamPath) !== entry.upstreamBlob);
  assert.equal(changed.length, 0, label + " upstream drift:\n" +
    changed.map(entry => "  " + entry.upstreamPath + ": expected " + entry.upstreamBlob +
      ", actual " + (tree.get(entry.upstreamPath) ?? "missing")).join("\n"));
}

function checkUpstream(manifest) {
  const latest = execFileSync(process.platform === "win32" ? "npm.cmd" : "npm",
    ["view", "@assistant-ui/react", "dist-tags.latest", "--registry=https://registry.npmjs.org"],
    { encoding: "utf8", timeout: 60000 }).trim();
  assert.match(latest, version, "Expected a stable published assistant-ui release");
  const dir = mkdtempSync(join(tmpdir(), "assistant-ui-upstream-"));
  const git = (...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", timeout: 90000 });
  try {
    git("init", "--quiet");
    function fetchTag(tag) {
      git("fetch", "--quiet", "--no-tags", "--depth=1", source, "refs/tags/" + tag);
      return git("rev-parse", "FETCH_HEAD^{commit}").trim();
    }
    function tree(commit) {
      return new Map(git("ls-tree", "-r", "-z", commit).split("\0").filter(Boolean).map(line => {
        const tab = line.indexOf("\t");
        return [line.slice(tab + 1), line.slice(0, tab).split(" ")[2]];
      }));
    }
    const pinned = fetchTag(manifest.upstream.reactTag);
    assert.equal(pinned, manifest.upstream.commit, "Pinned React release commit changed");
    checkTree(manifest, tree(pinned), manifest.upstream.reactTag);
    const pi = fetchTag(manifest.upstream.packageTag);
    assert.equal(pi, manifest.upstream.packageCommit, "Pinned Pi release commit changed");
    checkTree(manifest, tree(pi), manifest.upstream.packageTag);
    const latestTag = "@assistant-ui/react@" + latest;
    const current = latestTag === manifest.upstream.reactTag ? pinned : fetchTag(latestTag);
    checkTree(manifest, tree(current), latestTag);
    console.log("Pinned release and latest stable upstream blobs match (" + latestTag + ")");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const manifest = JSON.parse(readFileSync(join(root, "docs/assistant-ui-source.json"), "utf8"));
  checkLocal(root, manifest);
  console.log("assistant-ui copied-source drift: " + manifest.files.length + " exact upstream blobs match");
  if (process.argv.includes("--upstream")) checkUpstream(manifest);
}
