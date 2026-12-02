// @ts-check
/**
 * @type {import('@stryker-mutator/api/core').PartialStrykerOptions}
 */
export default {
  $schema: "./node_modules/@stryker-mutator/core/schema/stryker-schema.json",
  packageManager: "npm",
  testRunner: "vitest",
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
