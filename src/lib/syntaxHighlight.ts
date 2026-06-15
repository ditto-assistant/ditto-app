import Prism from "prismjs"
import "prismjs/components/prism-markup"
import "prismjs/components/prism-css"
import "prismjs/components/prism-clike"
import "prismjs/components/prism-javascript"
import "prismjs/components/prism-typescript"
import "prismjs/components/prism-jsx"
import "prismjs/components/prism-tsx"
import "prismjs/components/prism-json"
import "prismjs/components/prism-bash"
import "prismjs/components/prism-python"
import "prismjs/components/prism-go"
import "prismjs/components/prism-rust"
import "prismjs/components/prism-java"
import "prismjs/components/prism-c"
import "prismjs/components/prism-cpp"
import "prismjs/components/prism-csharp"
import "prismjs/components/prism-markup-templating"
import "prismjs/components/prism-php"
import "prismjs/components/prism-ruby"
import "prismjs/components/prism-swift"
import "prismjs/components/prism-kotlin"
import "prismjs/components/prism-sql"
import "prismjs/components/prism-diff"
import "prismjs/components/prism-docker"
import "prismjs/components/prism-yaml"
import "prismjs/components/prism-toml"
import "prismjs/components/prism-markdown"

const languageAliases: Record<string, string> = {
  csharp: "csharp",
  cs: "csharp",
  cxx: "cpp",
  dockerfile: "docker",
  htm: "markup",
  html: "markup",
  js: "javascript",
  md: "markdown",
  plaintext: "text",
  py: "python",
  rb: "ruby",
  shell: "bash",
  sh: "bash",
  text: "text",
  ts: "typescript",
  yml: "yaml",
}

export const escapeCodeHtml = (code: string) =>
  code
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")

export const normalizeSyntaxLanguage = (language?: string | null) => {
  const normalized = (language ?? "")
    .trim()
    .split(/\s+/)[0]
    ?.toLowerCase()
    .replace(/[^a-z0-9_+.#-]/g, "")
    .slice(0, 32)

  if (!normalized) return ""
  return languageAliases[normalized] ?? normalized
}

export const codeLanguageClass = (language?: string | null) =>
  normalizeSyntaxLanguage(language) || "text"

export const highlightCodeToHtml = (code: string, language?: string | null) => {
  const normalizedLanguage = normalizeSyntaxLanguage(language)
  if (!normalizedLanguage || normalizedLanguage === "text") {
    return escapeCodeHtml(code)
  }

  const grammar = Prism.languages[normalizedLanguage]
  if (!grammar) return escapeCodeHtml(code)

  try {
    return Prism.highlight(code, grammar, normalizedLanguage)
  } catch {
    return escapeCodeHtml(code)
  }
}
