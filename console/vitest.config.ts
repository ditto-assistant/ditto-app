import { configDefaults, defineConfig } from "vitest/config";
import solid from "vite-plugin-solid";

// world-invariants rebuilds every simulator scenario and was 26 of the suite's
// ~37s, so it runs nightly (`bun run test:world-invariants`, in the Browser
// regressions workflow) instead of on every PR.
const nightlyOnly = process.env.VITEST_WORLD_INVARIANTS
  ? []
  : ["tools/mock-api/world-invariants.test.ts"];

export default defineConfig({
  plugins: [solid()],
  test: {
    environment: "jsdom",
    include: ["**/*.test.{ts,tsx}"],
    exclude: [...configDefaults.exclude, ...nightlyOnly],
    setupFiles: ["./vitest.setup.ts"],
  },
});
