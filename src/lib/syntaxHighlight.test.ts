import { describe, expect, it } from "vitest"
import { highlightCodeToHtml, normalizeSyntaxLanguage } from "./syntaxHighlight"

describe("syntax highlighting", () => {
  it("normalizes common language aliases", () => {
    expect(normalizeSyntaxLanguage("tsx")).toBe("tsx")
    expect(normalizeSyntaxLanguage("ts")).toBe("typescript")
    expect(normalizeSyntaxLanguage("html")).toBe("markup")
    expect(normalizeSyntaxLanguage("sh")).toBe("bash")
  })

  it("emits Prism tokens for supported languages", () => {
    const html = highlightCodeToHtml("const value = 1", "tsx")
    expect(html).toContain('class="token keyword"')
    expect(html).toContain("const")
  })

  it("escapes unsupported or plain text code", () => {
    expect(highlightCodeToHtml("<script>", "not-a-real-language")).toBe(
      "&lt;script&gt;"
    )
  })
})
