import { describe, expect, it } from "vitest"
import { toOneByteScript } from "./one-byte-scripts"

const PAD = `;/*${"x".repeat(2000)}*/`
const run = (code: string) => new Function(`return ${code}`)() as unknown

describe("toOneByteScript", () => {
  it.each([
    ['"Loading…"', "strings"],
    ["`${1}… 🎉`", "templates and characters outside the first plane"],
    ['"a—b".replace(/[—–]/g, "→")', "patterns"],
    ['/^\\p{L}|🚀$/u.test("🚀")', "unicode patterns"],
    ["((π) => π)(3)", "names"],
    ['"\\…"', "a character that is already escaped"],
    ['"\\\\…"', "a character after a real backslash"],
  ])("keeps the value of %s (%s)", (code) => {
    const narrow = toOneByteScript(code + PAD)
    expect(/^[\u0000-\u00ff]*$/.test(narrow)).toBe(true)
    expect(run(narrow)).toEqual(run(code))
  })

  it("leaves text that a tag reads as written", () => {
    const code = `String.raw\`…\`${PAD}`
    expect(toOneByteScript(code)).toBe(code)
  })

  it("leaves files that are mostly wide text, and files with none", () => {
    expect(toOneByteScript('"日本語の文章"')).toBe('"日本語の文章"')
    expect(toOneByteScript('"é"')).toBe('"é"')
  })
})
