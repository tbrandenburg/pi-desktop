"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createHash } = require("node:crypto");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { artifacts, platformKey, releaseManifest, selectArtifact } = require("../lib/artifacts.cjs");
const { install } = require("../lib/install.cjs");

const version = "1.2.3";
const bytes = Buffer.from("fixture executable");
const digest = createHash("sha256").update(bytes).digest("hex");
const release = () => ({
  tag_name: "v1.2.3", draft: false, prerelease: false,
  assets: Object.values(artifacts(version)).map(name => ({
    name, state: "uploaded", digest: "sha256:" + digest, size: bytes.length,
  })),
});
const asset = () => selectArtifact(version, releaseManifest(version, release()), "linux", "x64");

test("exact release artifact names, architecture support and version URL", () => {
  assert.deepEqual(artifacts(version), {
    "linux-x64": "pi-desktop-1.2.3-linux-x86_64.AppImage",
    "win32-x64": "pi-desktop-1.2.3-win-x64-portable.exe",
    "darwin-universal": "pi-desktop-1.2.3-mac-universal.zip",
  });
  assert.equal(platformKey("darwin", "arm64"), "darwin-universal");
  assert.equal(platformKey("darwin", "x64"), "darwin-universal");
  assert.equal(platformKey("win32", "x64"), "win32-x64");
  assert.throws(() => platformKey("linux", "arm64"), /Unsupported/);
  assert.throws(() => artifacts("../bad"), /stable/);
  assert.equal(asset().url, "https://github.com/tbrandenburg/pi-desktop/releases/download/v1.2.3/pi-desktop-1.2.3-linux-x86_64.AppImage");
});

test("manifest rejects incomplete, wrong, unpublished and invalid releases", () => {
  const missing = release(); missing.assets.pop();
  assert.throws(() => releaseManifest(version, missing), /Missing uploaded asset/);
  assert.throws(() => releaseManifest(version, { ...release(), draft: true }), /published stable/);
  assert.throws(() => releaseManifest("1.2.4", release()), /published stable/);
  const invalid = release(); invalid.assets[0].digest = null;
  assert.throws(() => releaseManifest(version, invalid), /SHA-256/);
  const manifest = releaseManifest(version, release());
  manifest.artifacts["linux-x64"].name = "../wrong";
  assert.throws(() => selectArtifact(version, manifest, "linux", "x64"), /Invalid release/);
});

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "pi-desktop-npm-"));
  t.after(() => fs.rm(root, { force: true, recursive: true }));
  return root;
}

test("cold download, cache hit and tamper rejection", async t => {
  const root = await fixture(t);
  let downloads = 0;
  const opts = { root, report() {}, fetchImpl: async () => { downloads++; return new Response(bytes); } };
  const binary = await install(asset(), version, opts);
  assert.deepEqual(await fs.readFile(binary), bytes);
  assert.equal(await install(asset(), version, opts), binary);
  assert.equal(downloads, 1);
  await fs.writeFile(binary, Buffer.alloc(bytes.length));
  await assert.rejects(install(asset(), version, opts), /SHA-256 mismatch/);
  assert.equal(downloads, 1);
});

test("invalid or interrupted download leaves no runnable installation", async t => {
  const root = await fixture(t);
  for (const [response, error] of [
    [new Response(Buffer.alloc(bytes.length)), /SHA-256 mismatch/],
    [new Response(Buffer.alloc(bytes.length + 1)), /exceeds expected size/],
    [new Response("missing", { status: 404 }), /HTTP 404/],
  ]) {
    await assert.rejects(install(asset(), version, { root, report() {}, fetchImpl: async () => response }), error);
    assert.deepEqual(await fs.readdir(path.join(root, version)), []);
  }
});

test("concurrent installers converge on one verified cache entry", async t => {
  const root = await fixture(t);
  const opts = { root, report() {}, fetchImpl: async () => new Response(bytes) };
  const paths = await Promise.all([install(asset(), version, opts), install(asset(), version, opts)]);
  assert.equal(paths[0], paths[1]);
  assert.deepEqual(await fs.readdir(path.join(root, version)), ["linux-x64-" + digest]);
});

test("macOS extraction happens only after verification and uses stable bundle path", async t => {
  const root = await fixture(t);
  const mac = selectArtifact(version, releaseManifest(version, release()), "darwin", "arm64");
  let extractions = 0;
  const opts = { root, report() {}, fetchImpl: async () => new Response(bytes),
    extract: async (archive, directory) => {
      extractions++;
      assert.deepEqual(await fs.readFile(archive), bytes);
      const exe = path.join(directory, "pi-desktop.app", "Contents", "MacOS", "pi-desktop");
      await fs.mkdir(path.dirname(exe), { recursive: true });
      await fs.writeFile(exe, bytes, { mode: 0o700 });
    } };
  const binary = await install(mac, version, opts);
  assert.equal(await install(mac, version, opts), binary);
  assert.equal(extractions, 1);
  assert.ok(binary.endsWith(path.join("pi-desktop.app", "Contents", "MacOS", "pi-desktop")));
});

test("launcher help and version do not fetch or require release metadata", () => {
  const cli = path.join(__dirname, "../bin/pi-desktop.cjs");
  const help = spawnSync(process.execPath, [cli, "--help"], { encoding: "utf8" });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /Usage: pi-desktop/);
  const versionResult = spawnSync(process.execPath, [cli, "--version"], { encoding: "utf8" });
  assert.equal(versionResult.status, 0);
  assert.equal(versionResult.stdout.trim(), require("../package.json").version);
});
