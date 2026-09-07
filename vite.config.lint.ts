import { defineConfig } from "vitest/config"

export default defineConfig({
  test: {
    environment: "node",
    // Node-only tests for repository scripts (lint rules, preview tooling).
    include: ["scripts/**/*.test.ts"],
  },
})
