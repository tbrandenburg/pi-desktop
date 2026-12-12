// Comparison-only dependencies: never touch the production package or lockfile.
import { mkdir, mkdtemp, copyFile, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { build } from "vite";

const out = resolve("e2e-artifacts/library-comparison");
const work = await mkdtemp(join(tmpdir(), "pi-app-libraries-"));
await mkdir(out, { recursive: true });
try {
  await writeFile(join(work, "package.json"), JSON.stringify({
    name: "pi-desktop-library-probe", version: "0.0.0", private: true, type: "module",
    dependencies: { "generative-frame": "0.0.13", "@modelcontextprotocol/ext-apps": "2.1.0", "zod": "4.6.7" },
  }));
  const npm = args => execFileSync("npm", args, { cwd: work, stdio: "inherit" });
  npm(["install", "--package-lock-only", "--ignore-scripts", "--no-audit", "--no-fund"]);
  npm(["ci", "--ignore-scripts", "--no-audit", "--no-fund"]);
  await copyFile(join(work, "package-lock.json"), join(out, "comparison-lock.json"));
  const lock = JSON.parse(await readFile(join(work, "package-lock.json"), "utf8"));
  const audit = spawnSync("npm", ["audit", "--omit=dev", "--json"], { cwd: work, encoding: "utf8" });
  await writeFile(join(out, "comparison-audit.json"), audit.stdout || audit.stderr || "Audit unavailable");
  await writeFile(join(out, "dependencies.json"), JSON.stringify({
    packageCount: Object.keys(lock.packages).length - 1,
    auditExitCode: audit.status,
    versions: Object.fromEntries(Object.entries(lock.packages).filter(([name]) => name).map(([name, p]) => [name, p.version])),
  }, null, 2));
  await copyFile(resolve("scripts/e2e/library-probe-zod.mjs"), join(work, "library-probe-zod.mjs"));
  for (const candidate of ["generative-frame", "app-bridge"]) {
    const entry = join(work, candidate + ".mjs");
    await copyFile(resolve("scripts/e2e/library-probe-" + candidate + ".mjs"), entry);
    // Browser-only IIFE for Playwright's trusted test harness. Never packaged.
    await build({ configFile: false, root: work, publicDir: false, build: {
      outDir: out, emptyOutDir: false, minify: true,
      lib: { entry, name: "NativeAppLibraryProbe", formats: ["iife"], fileName: () => candidate + ".js" },
    } });
  }
} finally { await rm(work, { recursive: true, force: true }); }
