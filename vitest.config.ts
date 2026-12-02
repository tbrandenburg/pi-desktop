import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx", "scripts/**/*.test.mjs"],
    coverage: {
      provider: "v8",
      reporter: ["text", "json-summary"],
      include: ["src/**/*.{ts,tsx,mts,cts}"],
      // Verbatim third-party registry code is not our coverage responsibility.
      exclude: ["src/renderer/upstream/**", "**/*.d.ts", "src/**/*.test.ts", "src/**/*.test.tsx", ".worktrees/**"],
    },
  },
});
