import { defineConfig } from "@faircopy/config"

// Only the trusted wrapper selects files. Treat every title/description as
// its own prose segment, without manufacturing Markdown punctuation.
export default defineConfig({
  files: [],
  noGitignore: true,
  adapters: [
    {
      name: "release-note-prose",
      extensions: [".txt"],
      async extract(_file: string, source: string) {
        let offset = 0
        return source
          .split("\n")
          .filter(Boolean)
          .map((text) => {
            const start = source.indexOf(text, offset)
            offset = start + text.length
            return {
              text,
              sourceMap: Array.from(
                { length: text.length },
                (_, i) => start + i
              ),
            }
          })
      },
    },
  ],
  rulesets: ["@faircopy/rules-nlp"],
  rules: {
    "no-em-dash": "error",
    "no-weasel-words": "error",
    "no-rhetorical-scaffolding": "error",
    "no-filter-words": "error",
    "no-redundant-phrases": "error",
    "no-llm-speak": "error",
    "no-jargon": "warn",
    "@faircopy/rules-nlp/no-passive-voice": "warn",
    "no-weak-modals": "warn",
    "no-stacked-adjectives": "warn",
    "no-nominalized-phrases": "warn",
  },
})
