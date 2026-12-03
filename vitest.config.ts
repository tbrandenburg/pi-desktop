import { defineConfig } from "vitest/config";

export default defineConfig({
  // Vite's default Oxc filter excludes .cts; test the actual sandboxed preload.
  oxc: { include: /\.(?:[cm]?ts|[jt]sx)$/ },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx", "src/**/*.test.mts", "src/**/*.test.cts", "scripts/**/*.test.mjs"],
    coverage: {
      provider: "v8",
      reporter: ["text", "json-summary"],
      include: ["src/**/*.{ts,tsx,mts,cts}"],
      // Only verbatim upstream code and test files are excluded.
      exclude: ["src/renderer/upstream/**", "**/*.d.ts", "src/**/*.test.*", ".worktrees/**"],
    },
  },
});
