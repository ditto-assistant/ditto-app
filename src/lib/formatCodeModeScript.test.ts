import { describe, expect, it } from "vitest"
import { formatCodeModeScript } from "./formatCodeModeScript"

describe("formatCodeModeScript", () => {
  it("expands minified tool calls and nested arguments", async () => {
    const source =
      'const r=mcp.search_memories({queries:["Alex Jared Slack conversation thread","Alex and Jared Slack"],limit:30,timezone:"America/New_York"});return r;'
    const result = await formatCodeModeScript(source)
    expect(result).toContain("  queries: [\n")
    expect(result).toContain("  limit: 30,\n")
    expect(result).toContain("\nreturn r;")
  })

  it("preserves shell escapes, template strings, regexes and comments", async () => {
    const source =
      "const re=/[{},;]/g;/* keep */return bash(\"printf 'b\\na\\nb\\n'; printf 'ok\\n'\");"
    const result = await formatCodeModeScript(source)
    expect(result).toContain("/[{},;]/g")
    expect(result).toContain("/* keep */")
    expect(result).toContain("\"printf 'b\\na\\nb\\n'; printf 'ok\\n'\"")
    expect(
      await formatCodeModeScript("return `value: ${JSON.stringify({a:1})}`;")
    ).toContain("`value: ${JSON.stringify({ a: 1 })}`")
  })

  it("does not turn an ASI return into a returned object", async () => {
    expect(await formatCodeModeScript("return\n{value: 1}")).toMatch(
      /^return;\n/
    )
  })

  it("returns malformed and oversized source unchanged", async () => {
    for (const source of ["const r = mcp.search({", " ", "x".repeat(65537)]) {
      expect(await formatCodeModeScript(source)).toBe(source)
    }
  })
})
