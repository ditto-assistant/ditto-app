import { describe, expect, it } from "vitest"
import { groupMeMessageParts } from "./groupMeMessageParts"

describe("GroupMe message parts", () => {
  it("keeps the whole draft and counts Unicode characters instead of UTF-16 units", () => {
    const text = "🙂".repeat(4001)
    const parts = groupMeMessageParts(text)!
    expect(parts).toEqual(["🙂".repeat(4000), "🙂"])
    expect(parts.join("")).toBe(text)
  })

  it.each(["👨‍👩‍👧‍👦", "e\u0301", "🇨🇦", "👍🏽"])(
    "keeps the %s grapheme together at the boundary",
    (grapheme) => {
      const text = "x".repeat(3999) + grapheme + " after"
      const parts = groupMeMessageParts(text)!
      expect(parts).toEqual(["x".repeat(3999), grapheme + " after"])
      expect(parts.join("")).toBe(text)
    }
  )

  it("moves a selected mention intact with its emoji prefix and preserves whitespace", () => {
    const prefix = "🙂".repeat(3995) + "  "
    const label = "@Maya Jones"
    const text = prefix + label + "\n\nnext paragraph"
    expect(groupMeMessageParts(text, [{ userId: "maya", label }])).toEqual([
      prefix,
      label + "\n\nnext paragraph",
    ])
  })

  it("counts repeated selected mentions independently", () => {
    const label = "@Maya"
    const text = "x".repeat(3998) + label + "x".repeat(3994) + label
    const parts = groupMeMessageParts(text, [
      { userId: "maya", label },
      { userId: "maya", label },
    ])!
    expect(parts).toHaveLength(3)
    expect(parts[0]).toBe("x".repeat(3998))
    expect(parts[1]).toBe(label + "x".repeat(3994))
    expect(parts[2]).toBe(label)
    expect(parts.join("")).toBe(text)
  })

  it("keeps every part within the provider limit without dropping text", () => {
    const text = "line with spaces\n".repeat(1000)
    const parts = groupMeMessageParts(text)!
    expect(parts.join("")).toBe(text)
    expect(parts.every((part) => Array.from(part).length <= 4000)).toBe(true)
  })

  it("bounds one send and refuses a grapheme or mention that cannot fit", () => {
    expect(groupMeMessageParts("x".repeat(40000))).toHaveLength(10)
    expect(groupMeMessageParts("x".repeat(40001))).toBeNull()
    expect(groupMeMessageParts("e" + "\u0301".repeat(4000))).toBeNull()
    expect(
      groupMeMessageParts("x".repeat(4001), [
        { userId: "maya", label: "x".repeat(4001) },
      ])
    ).toBeNull()
    expect(groupMeMessageParts("x" + " ".repeat(7999) + "y")).toBeNull()
  })
})
