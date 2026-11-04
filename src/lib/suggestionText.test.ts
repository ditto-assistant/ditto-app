import { describe, expect, it } from "vitest"
import { viewFollowUps } from "@/a2ui/bridge/viewBridge"
import { distinctSuggestions, suggestionTextKey } from "./suggestionText"

describe("suggestionTextKey", () => {
  it("ignores case, spacing, zero-width characters and closing punctuation", () => {
    expect(suggestionTextKey("  Run​ the   Tests. ")).toBe("run the tests")
    expect(suggestionTextKey("“Run the tests!”")).toBe("run the tests")
  })

  it("keeps different requests different", () => {
    expect(suggestionTextKey("Run the tests")).not.toBe(
      suggestionTextKey("Run the unit tests")
    )
  })
})

describe("distinctSuggestions", () => {
  it("keeps the first spelling of each suggestion and drops blanks", () => {
    expect(
      distinctSuggestions([" Run the tests", "run the tests.", "", "Ship it"])
    ).toEqual(["Run the tests", "Ship it"])
  })
})

// #3759: a card's follow-ups rendered the same request as two buttons.
describe("viewFollowUps", () => {
  it("renders each follow-up once", () => {
    expect(
      viewFollowUps({
        next: ["Compare their tradeoffs", "compare their tradeoffs.", "  "],
      })
    ).toEqual(["Compare their tradeoffs"])
  })
})
