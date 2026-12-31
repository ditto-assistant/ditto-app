import { defineConfig } from "vitest/config"

export default defineConfig({
  test: {
    environment: "node",
    include: [
      "desktop/*.test.ts",
      "desktop/agentTraces/**/*.test.ts",
      "desktop/identity/**/*.test.ts",
      "desktop/launcher/**/*.test.ts",
      "desktop/transport/**/*.test.ts",
    ],
    // Avoid competing filesystem fixtures on Windows runners.
    maxWorkers: process.platform === "win32" ? 1 : 2,
  },
})
