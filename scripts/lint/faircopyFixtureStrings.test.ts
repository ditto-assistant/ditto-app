import { describe, expect, it } from "vitest"
import {
  cookLiteral,
  extractFixtureStrings,
  isProse,
} from "./faircopyFixtureStrings"

const EM = String.fromCharCode(0x2014)

/** Every non-escape character must map back to the identical source char. */
function expectFaithfulMap(source: string, text: string, map: number[]) {
  expect(map).toHaveLength(text.length)
  for (let i = 0; i < text.length; i++) {
    const at = source[map[i]]
    if (at === "\\") continue // escape sequence: mapped to its backslash
    expect(at).toBe(text[i])
  }
}

describe("faircopy fixture-string adapter", () => {
  it("extracts prose literals and maps an em dash to its exact offset", () => {
    const source = [
      `import { x } from "./not prose at all"`,
      `export const reply = { text: "Shipped the beta ${EM} next up, onboarding." }`,
      `const id = "sim-agent-1"`,
      `const cls = "flex items-center gap-2"`,
      `const url = "https://heyditto.ai/demo"`,
    ].join("\n")
    const found = extractFixtureStrings("src/simulator/fixture.ts", source)
    expect(found.map((f) => f.text)).toEqual([
      `Shipped the beta ${EM} next up, onboarding.`,
    ])
    const [prose] = found
    expectFaithfulMap(source, prose.text, prose.sourceMap)
    const dash = prose.text.indexOf(EM)
    expect(source[prose.sourceMap[dash]]).toBe(EM)
    expect(prose.sourceMap[dash]).toBe(source.indexOf(EM))
  })

  it("maps escaped characters and template chunks back to the source", () => {
    const source =
      "const a = `Hi ${name}, the review moved\\u2014again, to Friday.`\n" +
      'const b = "She said \\"ship it\\" and left.\\nThen the build broke."\n'
    const found = extractFixtureStrings("src/simulator/fixture.ts", source)
    expect(found.map((f) => f.text)).toEqual([
      `, the review moved${EM}again, to Friday.`,
      'She said "ship it" and left.\nThen the build broke.',
    ])
    for (const item of found)
      expectFaithfulMap(source, item.text, item.sourceMap)
    const escaped = found[0]
    // The cooked em dash points at the backslash of its unicode escape.
    expect(source.slice(escaped.sourceMap[escaped.text.indexOf(EM)])).toMatch(
      /^\\u2014again/
    )
  })

  it("skips tests, console diagnostics and property keys", () => {
    expect(
      extractFixtureStrings(
        "src/simulator/x.test.ts",
        `const t = "A test only string ${EM} never shown."`
      )
    ).toEqual([])
    const found = extractFixtureStrings(
      "src/simulator/x.ts",
      [
        `console.warn("Simulator request failed for this route")`,
        `const o = { "Display name here": 1 }`,
      ].join("\n")
    )
    expect(found).toEqual([])
  })

  it("classifies prose conservatively", () => {
    expect(isProse("Review the onboarding flow")).toBe(true)
    expect(isProse("sim-user-001")).toBe(false)
    expect(isProse("text-sm font-medium text-muted-foreground")).toBe(false)
    expect(isProse("/api/v5/users/:id")).toBe(false)
    expect(isProse("GET")).toBe(false)
  })

  it("normalizes template CRLF like the runtime does", () => {
    const cooked = cookLiteral("one\r\ntwo", 10, true)
    expect(cooked.text).toBe("one\ntwo")
    expect(cooked.sourceMap).toEqual([10, 11, 12, 13, 15, 16, 17])
  })
})
