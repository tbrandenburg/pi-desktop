#!/usr/bin/env node
"use strict";

const path = require("node:path");
const { spawn } = require("node:child_process");
const { version, engines } = require("../package.json");
const { selectArtifact } = require("../lib/artifacts.cjs");
const { install } = require("../lib/install.cjs");

async function main(args) {
  if (args.length === 1 && ["--help", "-h"].includes(args[0])) {
    console.log("Usage: pi-desktop [workspace]\nLaunch the packaged desktop app; downloads it on first use.");
    return;
  }
  if (args.length === 1 && ["--version", "-v"].includes(args[0])) {
    console.log(version);
    return;
  }
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (major < 22 || (major === 22 && minor < 19)) throw new Error("Node " + engines.node + " is required");
  if (args.length > 1 || args.some(arg => arg.startsWith("-"))) {
    throw new Error("Usage: pi-desktop [workspace]");
  }
  const workspace = args.map(arg => path.resolve(arg));
  const asset = selectArtifact(version, require("../checksums.json"), process.platform, process.arch);
  const binary = await install(asset, version);
  // No shell, no cwd change and no sandbox overrides. An absolute workspace
  // also survives the Windows portable application's extraction directory.
  const child = spawn(binary, workspace, { stdio: "inherit", cwd: process.cwd(), shell: false });
  child.once("error", error => {
    console.error("Could not launch pi-desktop: " + error.message);
    process.exitCode = 1;
  });
  child.once("exit", (code, signal) => {
    process.exitCode = code ?? (signal ? 1 : 0);
  });
}

main(process.argv.slice(2)).catch(error => {
  console.error("pi-desktop: " + error.message);
  process.exitCode = 1;
});
