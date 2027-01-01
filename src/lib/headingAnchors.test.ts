import { describe, expect, it } from "vitest"
import { headingIndexForFragment } from "./headingAnchors"

describe("headingIndexForFragment", () => {
  it.each([
    [["Intro", "Second part"], "#second-part", 1],
    [["Intro", "Second part"], "#Second-Part", 1],
    [["What's new?", "Q&A: costs_2027"], "#qa-costs_2027", 1],
    [["Setup & use"], "#setup--use", 0],
    [["Setup & use"], "#setup-use", 0],
    [["🚀 Launch"], "#launch", 0],
    [["Überblick", "日本語 の見出し"], "#%C3%BCberblick", 0],
    [["Überblick", "日本語 の見出し"], "#日本語-の見出し", 1],
    [["100%"], "#100%", -1],
  ])("finds the heading in %j for %s", (labels, fragment, index) => {
    expect(headingIndexForFragment(labels, fragment)).toBe(index)
  })

  it("counts repeated headings, skipping names already taken", () => {
    const labels = ["Notes", "Notes 1", "Notes", "Notes"]
    expect(headingIndexForFragment(labels, "#notes")).toBe(0)
    expect(headingIndexForFragment(labels, "#notes-1")).toBe(1)
    expect(headingIndexForFragment(labels, "#notes-2")).toBe(2)
    expect(headingIndexForFragment(labels, "#notes-3")).toBe(3)
  })

  it("finds nothing for an unknown or empty name", () => {
    expect(headingIndexForFragment(["Intro"], "#missing")).toBe(-1)
    expect(headingIndexForFragment(["Intro", "!!!"], "#")).toBe(-1)
    expect(headingIndexForFragment(["!!!"], "#-")).toBe(-1)
  })
})
