import { resolve } from "path"
import { defineConfig } from "vitest/config"

// Oracle files (@tanstack/oracles) only, in Node and without the app's Vite
// plugins. The main suite also runs them (its include covers
// src/**/*.test.ts); this config keeps the gap check light, since
// `oracle-gaps` reruns every owning oracle once per mutant.
export default defineConfig({
  resolve: {
    alias: [{ find: "@", replacement: resolve(import.meta.dirname, "src") }],
  },
  test: {
    environment: "node",
    include: ["src/**/*.oracle.test.ts"],
  },
})
