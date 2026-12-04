"use strict";

// Run only in a disposable release checkout. The root package remains private.
const fs = require("node:fs");
const path = require("node:path");
const { releaseManifest } = require("./lib/artifacts.cjs");
const { version } = require("../package.json");

const releaseFile = process.argv[2];
if (!releaseFile) throw new Error("Usage: node npm/prepare-release.cjs <release-api-json>");
const manifest = releaseManifest(version, JSON.parse(fs.readFileSync(releaseFile, "utf8")));
const packageFile = path.join(__dirname, "package.json");
const pkg = JSON.parse(fs.readFileSync(packageFile, "utf8"));
fs.writeFileSync(path.join(__dirname, "checksums.json"), JSON.stringify(manifest, null, 2) + "\n");
fs.writeFileSync(packageFile, JSON.stringify({ ...pkg, version, private: false }, null, 2) + "\n");
