import { defineConfig } from "@faircopy/config"
import { solid } from "@faircopy/solid"

export default defineConfig({
  files: ["src/**/*.{tsx,jsx}"],
  adapters: [solid()],
  rulesets: ["@faircopy/rules-nlp"],
  rules: {
    "no-em-dash": "error",
    // Existing product copy still contains this pattern. Keep it visible
    // without blocking adoption; clean rules remain hard failures.
    "no-weasel-words": "warn",
    "no-rhetorical-scaffolding": "error",
    "no-filter-words": "error",
    "no-passive-voice": "warn",
    "no-weak-modals": "warn",
    "no-stacked-adjectives": "warn",
    "no-nominalized-phrases": "warn",
  },
})
