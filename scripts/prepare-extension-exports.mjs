// One-time migration tool. Do not merge this branch into Pi Desktop.
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const target = resolve(process.argv[2]);
const desktop = JSON.parse(await readFile("package.json", "utf8"));
const lock = JSON.parse(await readFile("package-lock.json", "utf8"));
const tsconfig = JSON.parse(await readFile("tsconfig.extension.base.json", "utf8"));
const exact = name => {
  const version = lock.packages["node_modules/" + name]?.version;
  if (!version) throw Error("Missing locked dev dependency " + name);
  return version;
};
const writeJson = (path, value) => writeFile(path, JSON.stringify(value, null, 2) + "\n");
const run = (cwd, ...args) => {
  const result = spawnSync("npm", args, { cwd, stdio: "inherit" });
  if (result.status !== 0) throw Error("npm " + args.join(" ") + " failed: " + result.status);
};

for (const name of ["pi-llm7", "pi-multimedia"]) {
  const source = "extensions/" + name;
  const out = join(target, name);
  await mkdir(join(out, ".github", "workflows"), { recursive: true });
  for (const path of ["src", "Makefile", "vitest.config.mts"]) await cp(join(source, path), join(out, path), { recursive: true });
  for (const path of ["LICENSE", ".nvmrc", ".npmrc"]) await cp(path, join(out, path));
  const pkg = JSON.parse(await readFile(join(source, "package.json"), "utf8"));
  pkg.type = "commonjs";
  pkg.engines = desktop.engines;
  pkg.repository = { type: "git", url: "git+https://github.com/tbrandenburg/" + name + ".git" };
  pkg.devDependencies = { typescript: exact("typescript"), vitest: exact("vitest"), vite: exact("vite") };
  for (const dep of Object.keys(pkg.peerDependencies ?? {})) pkg.devDependencies[dep] = exact(dep);
  if (name === "pi-multimedia") pkg.devDependencies["@types/node"] = exact("@types/node");
  // Carry over relevant existing security pins. Do not copy any assistant-ui deps.
  pkg.overrides = Object.fromEntries(Object.entries(desktop.overrides).filter(([dep]) =>
    !dep.startsWith("@assistant-ui/") && dep !== "assistant-stream"));
  await writeJson(join(out, "package.json"), pkg);
  await writeJson(join(out, "tsconfig.json"), { ...tsconfig, include: ["src"], exclude: ["src/**/*.test.ts"] });
  await writeFile(join(out, ".gitignore"), "node_modules/\ndist/\ncoverage/\n*.tsbuildinfo\n.env\n.env.*\n");
  let readme = await readFile(join(source, "README.md"), "utf8");
  if (name === "pi-llm7") {
    readme = readme.replaceAll("make -C extensions/pi-llm7 ", "make ");
    readme = readme.replace("npm publish -w extensions/pi-llm7 --access public   # run from repo root", "npm publish --access public");
    readme = readme.replace("tracked only in `extensions/pi-llm7/package.json`", "tracked in `package.json`");
    const start = readme.indexOf("> **Scope availability note:**");
    const end = readme.indexOf("## Optional key", start);
    if (start >= 0 && end > start) readme = readme.slice(0, start) + "> npm publication has not been verified. Until published, build this repository locally and install its path using Pi.\n\n" + readme.slice(end);
    const publishing = readme.indexOf("## Publishing");
    if (publishing >= 0) readme = readme.slice(0, publishing) + "## Publishing\n\nPublishing is manual, requires npm scope access/MFA, and is independent of Pi Desktop releases.\n";
    const indexPath = join(out, "src", "index.ts");
    const index = await readFile(indexPath, "utf8");
    await writeFile(indexPath, index.replace("first-party pi extension", "standalone Pi extension").replace("The `llm7-status` command from #192 is retained as the cheap \"is the bundled\n * extension loaded?\" signal used by the packaged-app verification.", "The `llm7-status` command is retained for compatibility.").replace("Reports that pi-desktop's bundled pi-llm7 extension is loaded.", "Reports that the standalone pi-llm7 extension is loaded."));
  } else {
    readme = readme.replace("First-party pi extension, bundled with pi-desktop (see\n`electron-builder.yml`'s `extraResources`), registering", "Standalone, opt-in Pi extension, registering");
    readme += "\n## Development and local installation\n\nUse Node from `.nvmrc` and install ffmpeg/ffprobe. Run `npm ci`, `npm run check`, `npm test`, and `npm run build`. Install the built directory using `pi install /absolute/path/to/pi-multimedia`. Publishing is independent of Pi Desktop.\n";
  }
  readme += "\nOriginally developed in [pi-desktop](https://github.com/tbrandenburg/pi-desktop); historical issue numbers refer to that repository.\n";
  await writeFile(join(out, "README.md"), readme);
  let makefile = await readFile(join(out, "Makefile"), "utf8");
  makefile = makefile.replace(/## Install dependencies \(run from repo root workspace install normally;\n## this target lets the package be worked on standalone too\)\./, "## Install locked dependencies.").replace("\tnpm install\n", "\tnpm ci\n");
  await writeFile(join(out, "Makefile"), makefile);
  const ci = [
    "name: CI", "on: [push, pull_request]", "permissions:", "  contents: read", "jobs:", "  check:", "    runs-on: ubuntu-latest", "    timeout-minutes: 10", "    steps:",
    "      - uses: actions/checkout@v7", "        with:", "          persist-credentials: false", "      - uses: actions/setup-node@v7", "        with:", "          node-version-file: '.nvmrc'", "          cache: npm",
    ...(name === "pi-multimedia" ? ["      - run: sudo apt-get update && sudo apt-get install -y ffmpeg"] : []),
    "      - run: npm ci", "      - run: npm audit --omit=dev --audit-level=low", "      - run: npm run check", "      - run: npm test", "      - run: npm run build", "      - run: npm pack --dry-run", "",
  ].join("\n");
  await writeFile(join(out, ".github", "workflows", "ci.yml"), ci);

  run(out, "install", "--package-lock-only", "--ignore-scripts");
  run(out, "ci");
  run(out, "audit", "--omit=dev", "--audit-level=low");
  run(out, "run", "check");
  run(out, "test");
  run(out, "run", "build");
  run(out, "pack", "--dry-run");
  console.log("INDEPENDENT_EXTENSION_OK " + name);
}
