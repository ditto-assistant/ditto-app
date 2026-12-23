import { describe, expect, it } from "vitest"
import { MATH_SPAN, texToText } from "./mathText"

describe("texToText", () => {
  it("reads fractions, integrals and simple powers", () => {
    expect(texToText("\\int_0^1 x^2 dx = \\frac{1}{3}")).toBe("∫₀¹ x² dx = 1/3")
  })

  it("groups a script it cannot set as one character", () => {
    expect(texToText("e^{i\\pi}+1=0")).toBe("e^(iπ)+1=0")
    expect(texToText("a_{ij}")).toBe("a_(ij)")
  })

  it("parenthesises compound fraction parts and nested fractions", () => {
    expect(texToText("\\frac{a+b}{\\frac{1}{2}}")).toBe("(a+b)/(1/2)")
  })

  it("keeps the words of text wrappers and drops sizing commands", () => {
    expect(texToText("\\left( x \\right) \\text{ if } x \\geq 0")).toBe(
      "( x ) if x ≥ 0"
    )
  })

  it("keeps an unknown command as its name instead of dropping it", () => {
    expect(texToText("\\weird x")).toBe("weird x")
  })
})

describe("MATH_SPAN", () => {
  const inlineMatches = (text: string) =>
    [...text.matchAll(MATH_SPAN)].map((m) => m[1] ?? m[2] ?? m[3] ?? m[4])

  it("matches single-char, multi-char, and escaped-dollar inline spans without lookbehind", () => {
    expect(inlineMatches("Value $x$ and $a + b$ and $\\$5$")).toEqual([
      "x",
      "a + b",
      "\\$5",
    ])
  })

  it("leaves currency prices and spaced dollars untouched", () => {
    expect(inlineMatches("Costs $5 and $10, or $5-$10")).toEqual([])
    expect(inlineMatches("Spaced $ x$ and $x $ stay plain")).toEqual([])
  })
})
