import { describe, expect, it } from "vitest"
import { actionText, formatPicks, picksInAnswer } from "./genUIPicks"
import type { GenUISection } from "./genUIProtocol"

const section = (title: string, ...labels: string[]): GenUISection => ({
  type: "options",
  title,
  body: "",
  items: labels.map((label, index) => ({
    id: `${title}-${index}`,
    label,
    value: "",
    description: "",
    status: index === 0 ? "selected" : "ready",
  })),
})

describe("picks written into an answer and read back", () => {
  const commas = section("Cities", "Paris", "Paris, Texas", "Texas", "Rome")
  const question = section("Which one?", "A", "B")
  const same = section("Same", "X", "Y")
  const sameTitle: GenUISection = {
    ...same,
    items: same.items.map((item, i) => ({ ...item, id: `other-${i}` })),
  }
  const untitled = section("", "One", "Two")

  it.each([
    [[commas], ["Cities-1"]],
    [[commas], ["Cities-0", "Cities-3"]],
    [[commas], ["Cities-1", "Cities-2"]],
    [
      [question, untitled],
      ["Which one?-1", "-0", "-1"],
    ],
    [[question, untitled], ["-1"]],
    [[sameTitle, section("Same", "P", "Q")], ["Same-1"]],
  ])("round-trips %#", (sections, picked) => {
    const text = formatPicks(sections, picked)
    expect(
      picksInAnswer(sections, `Here is my answer.\n\n${text}\n\nBudget: 40`)
    ).toEqual(picked)
  })

  it("prefers the picks over a button text that looks like one", () => {
    expect(picksInAnswer([question], "Which one? A\n\nWhich one? B")).toEqual([
      "Which one?-1",
    ])
  })

  it("finds none in text that names no pick", () => {
    expect(picksInAnswer([question], "Which one? Neither")).toEqual([])
  })
})

describe("the text a button adds", () => {
  const sections = [section("Shell color", "White", "Pink")]
  const action = (response: string) => ({
    id: "go",
    label: "Order it",
    kind: "respond" as const,
    response,
    style: "primary" as const,
  })

  it("goes when it names a starting pick that was unpicked", () => {
    const white = action("I like white.")
    expect(actionText(white, sections, ["Shell color-0"], false)).toBe(
      "I like white."
    )
    expect(actionText(white, sections, ["Shell color-1"], false)).toBe("")
    expect(actionText(white, sections, ["Shell color-1"], true)).toBe(
      "Order it"
    )
  })

  it("stays when it names none", () => {
    expect(
      actionText(action("Whiteboard it."), sections, ["Shell color-1"], false)
    ).toBe("Whiteboard it.")
  })
})
