import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

const packages = ["pi-ai", "pi-agent-core", "pi-coding-agent"];

it.each([
  [["1.10.0", "1.10.0", "1.10.0"], true],
  [["1.10.0", "1.10.1", "1.10.0"], false],
  [["^1.10.0", "^1.10.0", "^1.10.0"], false],
  [["1.10.0", "1.10.0", undefined], false],
])("checks exact SDK pins %j (valid=%s)", (versions, valid) => {
  const root = mkdtempSync(join(tmpdir(), "pi-lockstep-"));
  try {
    mkdirSync(join(root, "scripts"));
    const script = join(root, "scripts", "check-pi-lockstep.mjs");
    copyFileSync(new URL("./check-pi-lockstep.mjs", import.meta.url), script);
    const dependencies = Object.fromEntries(packages.map((name, i) => [
      `@earendil-works/${name}`, versions[i],
    ]));
    writeFileSync(join(root, "package.json"), JSON.stringify({ dependencies }));
    const run = () => execFileSync(process.execPath, [script], { stdio: "pipe" });
    if (valid) expect(run().toString()).toContain("OK (1.10.0");
    else expect(run).toThrow(/identical exact stable version pins/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
