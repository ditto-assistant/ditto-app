import { defineConfig } from "@faircopy/config"
import { solid } from "@faircopy/solid"

const prose = {
  name: "prose",
  extensions: [".md", ".html"],
  async extract(_filePath: string, source: string) {
    return [
      {
        text: source,
        sourceMap: Array.from({ length: source.length }, (_, index) => index),
      },
    ]
  },
}

export default defineConfig({
  files: [
    "src/**/*.{ts,tsx}",
    "README.md",
    "PRODUCT.md",
    "docs/**/*.md",
    "public/**/*.html",
  ],
  ignore: [
    "src/WhatsNew/**",
    "src/components/ui/**",
    "src/lib/faircopyDocumentLint.ts",
  ],
  adapters: [
    prose,
    solid({
      skipTags: ["code", "pre", "script", "style"],
      lintProseProps: {
        props: ["aria-label", "description", "label", "placeholder", "title"],
      },
    }),
  ],
  rulesets: ["@faircopy/rules-nlp"],
  rules: {
    "no-em-dash": "warn",
    "no-weasel-words": [
      "warn",
      { words: ["actually", "truly", "really", "literally", "just"] },
    ],
    "no-rhetorical-scaffolding": "warn",
    "@faircopy/rules-nlp/no-filter-words": "warn",
    "@faircopy/rules-nlp/no-hedge-words": "warn",
    "@faircopy/rules-nlp/no-weak-modals": "warn",
  },
  output: {
    agentCompact: {
      snippets: "first",
      snippetChars: 160,
    },
  },
})
