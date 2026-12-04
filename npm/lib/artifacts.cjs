"use strict";

const repository = "tbrandenburg/pi-desktop";

function artifacts(version) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error("Expected a stable release version");
  return {
    "linux-x64": "pi-desktop-" + version + "-linux-x86_64.AppImage",
    "win32-x64": "pi-desktop-" + version + "-win-x64-portable.exe",
    "darwin-universal": "pi-desktop-" + version + "-mac-universal.zip",
  };
}

function platformKey(platform, arch) {
  if (platform === "darwin" && ["arm64", "x64"].includes(arch)) return "darwin-universal";
  if (["linux", "win32"].includes(platform) && arch === "x64") return platform + "-x64";
  throw new Error("Unsupported platform: " + platform + "/" + arch + ". See https://github.com/" + repository + "/releases");
}

function releaseManifest(version, release) {
  if (release.tag_name !== "v" + version || release.draft || release.prerelease) {
    throw new Error("Expected the published stable release v" + version);
  }
  const checksums = {};
  for (const [key, name] of Object.entries(artifacts(version))) {
    const matches = release.assets.filter(asset => asset.name === name);
    if (matches.length !== 1 || matches[0].state !== "uploaded" ||
        !/^sha256:[a-f0-9]{64}$/.test(matches[0].digest ?? "") ||
        !Number.isSafeInteger(matches[0].size) || matches[0].size <= 0) {
      throw new Error("Missing uploaded asset with SHA-256 digest: " + name);
    }
    checksums[key] = { name, sha256: matches[0].digest.slice(7), size: matches[0].size };
  }
  return { version, artifacts: checksums };
}

function selectArtifact(version, manifest, platform, arch) {
  const key = platformKey(platform, arch);
  const asset = manifest.artifacts?.[key];
  if (manifest.version !== version || asset?.name !== artifacts(version)[key] ||
      !/^[a-f0-9]{64}$/.test(asset.sha256 ?? "") ||
      !Number.isSafeInteger(asset.size) || asset.size <= 0) {
    throw new Error("Invalid release checksum manifest for " + version + "/" + key);
  }
  return { ...asset, key, url: "https://github.com/" + repository + "/releases/download/v" + version + "/" + asset.name };
}

module.exports = { artifacts, platformKey, releaseManifest, selectArtifact };
