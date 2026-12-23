import { describe, expect, it } from "vitest"

import {
  inlineMarkdownUnitMarks,
  nextOrderedMarkerText,
  parseInlineMarkdown,
} from "./composerRichText"

describe("composerRichText", () => {
  it("parses bold, italic, strike, code, and nested marks", () => {
    expect(
      parseInlineMarkdown(
        "Hello **bold**, *italic*, ~~strike~~, `code`, and ***both***"
      )
    ).toEqual([
      { text: "Hello ", marks: [] },
      { text: "bold", marks: ["bold"] },
      { text: ", ", marks: [] },
      { text: "italic", marks: ["italic"] },
      { text: ", ", marks: [] },
      { text: "strike", marks: ["strike"] },
      { text: ", ", marks: [] },
      { text: "code", marks: ["code"] },
      { text: ", and ", marks: [] },
      { text: "both", marks: ["bold", "italic"] },
    ])
  })

  it("keeps underscores literal inside identifiers, paths, and filenames", () => {
    expect(
      parseInlineMarkdown(
        "Check node_modules and __init__.py and /a/b_c/d_e.ts"
      )
    ).toEqual([
      {
        text: "Check node_modules and __init__.py and /a/b_c/d_e.ts",
        marks: [],
      },
    ])
  })

  it("does not let an unmatched leading underscore on a filename italicize following text", () => {
    expect(parseInlineMarkdown("_foo_bar.ts *important*")).toEqual([
      { text: "_foo_bar.ts ", marks: [] },
      { text: "important", marks: ["italic"] },
    ])
  })

  it("matches exact-length backtick runs for inline code spans", () => {
    expect(parseInlineMarkdown("`a``b`")).toEqual([
      { text: "a``b", marks: ["code"] },
    ])
    expect(parseInlineMarkdown("``a`b``")).toEqual([
      { text: "a`b", marks: ["code"] },
    ])
    const manyMismatches = "``" + "a`".repeat(2000) + "end"
    expect(parseInlineMarkdown(manyMismatches)).toEqual(
      [
        { text: "``", marks: [] },
        ...Array.from({ length: 1000 }, () => [
          { text: "a", marks: [] },
          { text: "a", marks: ["code"] },
        ]).flat(),
        { text: "end", marks: [] },
      ].reduce<{ text: string; marks: string[] }[]>((acc, item) => {
        const prev = acc.at(-1)
        if (prev && prev.marks.join(",") === item.marks.join(",")) {
          prev.text += item.text
        } else {
          acc.push({ text: item.text, marks: [...item.marks] })
        }
        return acc
      }, [])
    )
  })

  it("prefers closing an open italic span before opening nested bold", () => {
    expect(parseInlineMarkdown("*a**b*")).toEqual([
      { text: "ab", marks: ["italic"] },
    ])
    expect(parseInlineMarkdown("*a **b** c*")).toEqual([
      { text: "a ", marks: ["italic"] },
      { text: "b", marks: ["italic", "bold"] },
      { text: " c", marks: ["italic"] },
    ])
  })

  it("computes per-character marks with null for dropped delimiters", () => {
    const units = inlineMarkdownUnitMarks("**hi**")
    expect(units).toEqual([null, null, ["bold"], ["bold"], null, null])
  })

  it("increments ordered list markers while preserving delimiter and padding", () => {
    expect(nextOrderedMarkerText("1.")).toBe("2.")
    expect(nextOrderedMarkerText("9)")).toBe("10)")
    expect(nextOrderedMarkerText("01.")).toBe("02.")
  })
})
