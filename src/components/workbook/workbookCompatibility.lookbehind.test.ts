import { describe, expect, it } from "vitest"
import { markUnpaddedFractions } from "./workbookCompatibility"

// The normalization this replaced, verbatim (DITTO-1089).
function originalMarkUnpaddedFractions(format: string) {
  let unpaddedFraction = false
  const normalized = format.replace(
    /"(?:[^"]|"")*"|\\.|(?<![sS])[sS]\.0+/g,
    (token) => {
      if (!/^[sS]\.0+$/.test(token)) return token
      unpaddedFraction = true
      return `s${token}`
    }
  )
  return { normalized, unpaddedFraction }
}

const PIECES = [
  "s",
  "S",
  ".",
  "0",
  "00",
  '"',
  "\\",
  "h",
  "m",
  ":",
  " ",
  "[",
  "]",
]

describe("markUnpaddedFractions without lookbehind", () => {
  it("matches the lookbehind version on random formats", () => {
    let state = 0x1089
    const next = () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0
      return state / 2 ** 32
    }
    for (let run = 0; run < 20_000; run += 1) {
      let format = ""
      const length = Math.floor(next() * 12)
      for (let index = 0; index < length; index += 1)
        format += PIECES[Math.floor(next() * PIECES.length)]
      expect([format, markUnpaddedFractions(format)]).toEqual([
        format,
        originalMarkUnpaddedFractions(format),
      ])
    }
  })

  it("doubles only a lone seconds token", () => {
    expect(markUnpaddedFractions("m:s.00")).toEqual({
      normalized: "m:ss.00",
      unpaddedFraction: true,
    })
    expect(markUnpaddedFractions("m:ss.00").unpaddedFraction).toBe(false)
    // Quoted text is skipped, and an escaped s still counts as the s before.
    expect(markUnpaddedFractions('"s.0" \\ss.0').normalized).toBe(
      '"s.0" \\ss.0'
    )
  })
})
