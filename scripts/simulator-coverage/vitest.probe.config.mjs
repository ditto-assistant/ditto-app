import { defineConfig } from "vitest/config"
import base from "../../vite.config.ts"

// The app config with only the probe as a test file. VITE_SIMULATOR=true must
// be set by the caller before this module loads: vite.config.ts reads it at
// import time to install the simulator aliases. (.mjs keeps vite.config.ts out
// of the tsgo program, which does not type-check the Vite config.)
export default defineConfig((env) => {
  const config = base(env)
  return {
    ...config,
    test: {
      ...config.test,
      include: ["scripts/simulator-coverage/probe.simcov.ts"],
    },
  }
})
