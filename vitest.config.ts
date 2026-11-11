import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/**/*.test.ts", "apps/api/src/**/*.test.ts", "apps/local-worker/src/**/*.test.ts", "agents/**/*.test.ts", "scripts/**/*.test.ts"],
    // Integration tests share one Postgres test database; run files serially.
    fileParallelism: false,
    testTimeout: 20_000,
  },
});
