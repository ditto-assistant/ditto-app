import { describe, expect, it } from "vitest"
import { highlightCodeModeScript } from "./highlightCodeModeScript"

describe("highlightCodeModeScript", () => {
  it("colors JS tokens without changing any source text", () => {
    const source =
      '// comment\nconst r = mcp.search({query: "a < b", limit: 30, enabled: true}); return r;'
    const tokens = highlightCodeModeScript(source)
    expect(tokens.map((t) => t.text).join("")).toBe(source)
    for (const [text, kind] of [
      ["const", "keyword"],
      ["search", "function"],
      ["query", "property"],
      ['"a < b"', "string"],
      ["30", "number"],
      ["true", "number"],
      ["// comment", "comment"],
    ]) {
      expect(tokens.find((t) => t.text === text)?.className).toContain(
        `--cm-${kind}`
      )
    }
  })

  it("handles templates, regex and escaped shell strings without an HTML path", () => {
    const source =
      "const re=/[{},;]/g; const label=`value ${1 + 2}`; return bash(\"printf 'b\\na\\n' # <script>alert(1)</script>\");"
    const tokens = highlightCodeModeScript(source)
    expect(tokens.map((t) => t.text).join("")).toBe(source)
    expect(tokens.find((t) => t.text === "/[{},;]/g")?.className).toContain(
      "--cm-string"
    )
    expect(
      tokens.find((t) => t.text.includes("<script>"))?.className
    ).toContain("--cm-string")
  })

  it("bounds highlighted span count for dense scripts", () => {
    const source = "mcp.run({value:1});".repeat(1000)
    expect(source.length).toBeLessThan(64 * 1024)
    expect(highlightCodeModeScript(source)).toEqual([{ text: source }])
  })

  it("keeps incomplete and oversized snippets as one plain text token", () => {
    for (const source of ["const r = mcp.search({", " ", "x".repeat(65537)]) {
      expect(highlightCodeModeScript(source)).toEqual([{ text: source }])
    }
  })
})
