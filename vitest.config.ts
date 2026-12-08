import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    setupFiles: ["./vitest.setup.strip-git-env.ts"],
    include: ["src/**/*.test.ts"],
    testTimeout: 90_000,
    maxWorkers: "50%",
    execArgv: ["--max-old-space-size=8192"],
  },
});
