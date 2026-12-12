"use strict";

const { createHash } = require("node:crypto");
const { createReadStream, createWriteStream } = require("node:fs");
const fs = require("node:fs/promises");
const { homedir } = require("node:os");
const path = require("node:path");
const { Readable, Transform } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");

const exec = promisify(execFile);

function cacheRoot(platform = process.platform, env = process.env, home = homedir()) {
  const absolute = (value, fallback) => value && path.isAbsolute(value) ? value : fallback;
  if (platform === "darwin") return path.join(home, "Library", "Caches", "pi-desktop");
  if (platform === "win32") return path.join(absolute(env.LOCALAPPDATA, path.join(home, "AppData", "Local")), "pi-desktop", "Cache");
  return path.join(absolute(env.XDG_CACHE_HOME, path.join(home, ".cache")), "pi-desktop");
}

async function verify(file, asset) {
  const stat = await fs.lstat(file);
  if (!stat.isFile() || stat.size !== asset.size) throw new Error("Invalid cached or downloaded size: " + file);
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  if (hash.digest("hex") !== asset.sha256) throw new Error("SHA-256 mismatch: " + file);
}

async function download(asset, file, fetchImpl = globalThis.fetch) {
  const response = await fetchImpl(asset.url, { signal: AbortSignal.timeout(10 * 60 * 1000) });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new Error("Release download failed (HTTP " + response.status + "): " + asset.url);
  }
  let size = 0;
  const limit = new Transform({
    transform(chunk, _encoding, callback) {
      size += chunk.length;
      callback(size > asset.size ? new Error("Download exceeds expected size") : null, chunk);
    },
  });
  await pipeline(Readable.fromWeb(response.body), limit, createWriteStream(file, { flags: "wx", mode: 0o600 }));
  await verify(file, asset);
}

function executable(directory, asset) {
  return asset.key === "darwin-universal"
    ? path.join(directory, "pi-desktop.app", "Contents", "MacOS", "pi-desktop")
    : path.join(directory, asset.name);
}

async function checkInstall(directory, asset) {
  await verify(path.join(directory, asset.name), asset);
  const binary = executable(directory, asset);
  const stat = await fs.lstat(binary);
  if (!stat.isFile()) throw new Error("Missing application executable: " + binary);
  if (asset.key !== "win32-x64") await fs.access(binary, require("node:fs").constants.X_OK);
  return binary;
}

// Stage in the same filesystem and rename only after download and verification.
// A concurrent winner is safe to reuse after verification. Never run partial files.
async function install(asset, version, { root = cacheRoot(), fetchImpl = globalThis.fetch,
  extract = (archive, directory) => exec("/usr/bin/ditto", ["-x", "-k", archive, directory]),
  report = console.error } = {}) {
  const parent = path.join(root, version);
  const target = path.join(parent, asset.key + "-" + asset.sha256);
  await fs.mkdir(parent, { recursive: true, mode: 0o700 });
  try {
    await fs.lstat(target);
    try { return await checkInstall(target, asset); }
    catch (error) { throw new Error("Invalid cached application; close pi-desktop and remove " + target + ": " + error.message); }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const stage = await fs.mkdtemp(path.join(parent, ".download-"));
  try {
    report("Downloading pi-desktop " + version + " (" + asset.key + ")...");
    const file = path.join(stage, asset.name);
    await download(asset, file, fetchImpl);
    if (asset.key === "darwin-universal") await extract(file, stage);
    if (asset.key === "linux-x64") await fs.chmod(file, 0o700);
    await checkInstall(stage, asset);
    try { await fs.rename(stage, target); }
    catch (error) {
      if (!["EEXIST", "ENOTEMPTY", "EPERM", "EACCES"].includes(error.code)) throw error;
      // Windows and POSIX report different errors when another installer won.
      return await checkInstall(target, asset);
    }
    return await checkInstall(target, asset);
  } finally {
    await fs.rm(stage, { recursive: true, force: true });
  }
}

module.exports = { cacheRoot, verify, download, install, executable };
