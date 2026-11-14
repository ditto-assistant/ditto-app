import { describe, expect, it } from "vitest"
import type { AmnesiaResult } from "@/api/amnesiaAB"
import {
  edgeSpace,
  memoryNumbers,
  queueAmnesiaQuestion,
  revealSegments,
  revealText,
  sourceKind,
  suggestedQuestions,
  takeAmnesiaQuestion,
  usedMemories,
  wordCount,
} from "./amnesiaModel"

const copy = {
  subject: (_: string, vars?: Record<string, string>) =>
    `Next step on ${vars?.subject}?`,
  everyday: ["Cook?", "Week?", "Gift?"],
}

describe("suggestedQuestions", () => {
  it("leads with an everyday question and alternates with top subjects", () => {
    expect(
      suggestedQuestions(["Hiring", "hiring", "Pricing", "Launch"], copy).map(
        (q) => q.text
      )
    ).toEqual([
      "Cook?",
      "Next step on Hiring?",
      "Week?",
      "Next step on Pricing?",
    ])
  })

  it("fills with everyday questions when there are no subjects", () => {
    expect(suggestedQuestions([], copy, 3).map((q) => q.text)).toEqual([
      "Cook?",
      "Week?",
      "Gift?",
    ])
  })

  it("skips subjects too long to read as a chip", () => {
    const long = "x".repeat(41)
    expect(suggestedQuestions([long], copy, 2).map((q) => q.text)).toEqual([
      "Cook?",
      "Week?",
    ])
  })
})

describe("reveal", () => {
  it("shows whole words with their original spacing", () => {
    expect(revealText("one  two three", 2)).toBe("one  two")
    expect(revealText("one two", 0)).toBe("")
    expect(revealText("one two", 9)).toBe("one two")
  })

  it("spends the word budget across segments in order", () => {
    const shown = revealSegments(
      [{ text: "Make the " }, { text: "miso squash" }, { text: " tonight." }],
      3
    ).map((s) => s.shown)
    expect(shown).toEqual(["Make the ", "miso", ""])
    expect(wordCount("Make the miso squash tonight.")).toBe(5)
  })
})

describe("memories", () => {
  const result: AmnesiaResult = {
    question: "q",
    stranger: "s",
    segments: [],
    memories: [
      { id: "a", title: "A" },
      { id: "b", title: "B" },
      { id: "c", title: "C" },
    ],
    usedIds: ["c", "a"],
  }

  it("keeps only cited memories and numbers them by citation order", () => {
    expect(usedMemories(result).map((m) => m.id)).toEqual(["a", "c"])
    expect([...memoryNumbers(result)]).toEqual([
      ["c", 1],
      ["a", 2],
    ])
  })

  it("maps sources to an icon kind", () => {
    expect(sourceKind("chat:telegram:123")).toBe("telegram")
    expect(sourceKind("chat:slack:research")).toBe("slack")
    expect(sourceKind("mcp")).toBe("agent")
    expect(sourceKind(undefined)).toBe("chat")
  })

  it("hands a queued question to the surface exactly once", () => {
    queueAmnesiaQuestion("Plan my week")
    expect(takeAmnesiaQuestion()).toBe("Plan my week")
    expect(takeAmnesiaQuestion()).toBeNull()
  })
})

describe("share card layout", () => {
  // One unit per character keeps the arithmetic readable.
  const measure = (text: string) => text.length

  it("keeps each run's spacing and never shows redacted text", async () => {
    const { layoutRuns, redactionBars } = await import("./shareImage")
    const [line] = layoutRuns(
      measure,
      [
        { text: "Make the ", redact: false },
        { text: "miso squash", redact: true },
        { text: ". Done", redact: false },
      ],
      100,
      3
    )
    expect(line.map((w) => [w.x, w.text])).toEqual([
      [0, "Make"],
      [5, "the"],
      [9, "miso"],
      [14, "squash"],
      [20, "."],
      [22, "Done"],
    ])
    // The two redacted words merge into one bar covering "miso squash".
    expect(redactionBars(line)).toEqual([{ x: 9, w: 11 }])
  })

  it("wraps and stops at the line limit with an ellipsis", async () => {
    const { layoutRuns } = await import("./shareImage")
    const lines = layoutRuns(
      measure,
      [{ text: "aaaa bbbb cccc dddd eeee", redact: false }],
      9,
      2
    )
    expect(lines).toHaveLength(2)
    expect(lines[1].at(-1)?.text).toBe("dddd…")
  })
})

describe("edgeSpace", () => {
  it("keeps the highlight off surrounding spaces", () => {
    expect(edgeSpace(" more sage. ")).toEqual({
      lead: " ",
      core: "more sage.",
      trail: " ",
    })
    expect(edgeSpace("   ")).toEqual({ lead: "   ", core: "", trail: "" })
  })
})
