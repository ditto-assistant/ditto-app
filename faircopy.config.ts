import { defineConfig } from "@faircopy/config"
import { solid } from "@faircopy/solid"
import { fixtureStrings } from "./scripts/lint/faircopyFixtureStrings"

export default defineConfig({
  // JSX prose everywhere, plus prose string literals in the simulator's
  // plain-.ts fixtures: the heyditto.ai demo shows that copy to visitors.
  // Adapters are picked by extension, so `.ts` only reaches fixtureStrings.
  files: ["src/**/*.{tsx,jsx}", "src/simulator/**/*.ts"],
  adapters: [solid(), fixtureStrings()],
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
