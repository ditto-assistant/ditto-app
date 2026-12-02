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
