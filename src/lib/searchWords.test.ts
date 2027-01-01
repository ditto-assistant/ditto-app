import { describe, expect, it } from "vitest"
import { matchesSearchWords } from "./searchWords"

describe("matchesSearchWords", () => {
  const data = "QA test 0101 donn\u00e9es 🍐 #1 50%.csv"

  it.each([
    "test QA",
    "QA  test",
    " donnees ",
    "DONN\u00c9ES",
    "donne\u0301es 50%",
    "",
    "  ",
  ])("finds the file by %j", (query) =>
    expect(matchesSearchWords(data, query)).toBe(true)
  )

  it("finds a decomposed name, as macOS writes it", () => {
    expect(
      matchesSearchWords("Re\u0301sume\u0301.md", "r\u00e9sum\u00e9")
    ).toBe(true)
  })

  it("needs every word", () => {
    expect(matchesSearchWords(data, "QA guide")).toBe(false)
  })
})
