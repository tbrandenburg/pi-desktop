// @ts-check
/**
 * @type {import('@stryker-mutator/api/core').PartialStrykerOptions}
 */
export default {
  $schema: "./node_modules/@stryker-mutator/core/schema/stryker-schema.json",
  packageManager: "npm",
  testRunner: "vitest",
  // Stryker 10.1.1 uses the legacy TypeScript JS API to rewrite tsconfig
  // extends/references. TypeScript 7 no longer exposes that API, and Vitest
  // does not need the rewrite. Keep the real tsconfig in the sandbox unchanged.
  // Remove this non-existent path when upstream fixes stryker-js#6111.
  tsconfigFile: "no-tsconfig-rewrite",
  plugins: ["@stryker-mutator/vitest-runner"],
  // Electron bootstrap is covered by the real packaged CDP smoke; the
  // authorization module remains a mutation target. Upstream code is unmodified.
  mutate: ["src/**/*.ts", "src/**/*.tsx", "src/**/*.mts", "src/**/*.cts", "!src/**/*.test.*", "!src/renderer/upstream/**", "!src/main/index.mts"],
  coverageAnalysis: "perTest",
  reporters: ["clear-text", "progress", "html", "json"],
  thresholds: {
    high: 80,
    low: 60,
    // No baseline mutation score exists yet (only 8-9 test files). Never
    // hard-fail CI on a low score until a real baseline is established -
    // matches this repo's warn-first coverage philosophy (see
    // vitest.config.ts's coverage.thresholds comment).
    break: null,
  },
};
