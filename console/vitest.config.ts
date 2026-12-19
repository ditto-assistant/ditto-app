import { configDefaults, defineConfig } from "vitest/config";
import solid from "vite-plugin-solid";

// world-invariants rebuilds every simulator scenario and was 26 of the suite's
// ~37s. Run it on demand with `bun run test:world-invariants` or the
// Console browser regressions workflow.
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
