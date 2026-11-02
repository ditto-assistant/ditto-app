import { defineConfig } from "vitest/config"

export default defineConfig({
  test: {
    environment: "node",
    include: [
      "desktop/*.test.ts",
      "desktop/identity/**/*.test.ts",
      "desktop/transport/**/*.test.ts",
    ],
    maxWorkers: 2,
  },
})
