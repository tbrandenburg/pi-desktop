#!/usr/bin/env node
// Pi SDK packages are released in lockstep. Require identical exact stable
// version pins, not ranges or merely matching major/minor versions.
import { readFileSync } from "node:fs";

const packages = [
  "@earendil-works/pi-ai",
  "@earendil-works/pi-agent-core",
  "@earendil-works/pi-coding-agent",
];
const { dependencies = {} } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const versions = packages.map(name => dependencies[name]);
const exactVersion = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

if (versions.some(version => typeof version !== "string" || !exactVersion.test(version)) ||
    new Set(versions).size !== 1) {
  console.error("check-pi-lockstep: all three Pi SDK packages must have identical exact stable version pins:");
  for (const [i, name] of packages.entries()) {
    console.error(`  ${name}: ${versions[i] ?? "(missing)"}`);
  }
  process.exit(1);
}

console.log(`check-pi-lockstep: OK (${versions[0]} across all three packages)`);
