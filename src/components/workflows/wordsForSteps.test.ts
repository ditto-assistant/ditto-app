import { describe, expect, it } from "vitest"
import {
  nameStands,
  noWords,
  rememberWords,
  sentenceStands,
} from "./wordsForSteps"

const plan = {
  name: "Plan dinners",
  kind: "agentic" as const,
  goal: "Plan dinners.",
}
const send = { name: "Send it", kind: "script" as const, script: "return 1" }
const words = rememberWords(noWords, {
  steps: [plan, send],
  sentences: ["Plans dinners."],
})

describe("wordsForSteps", () => {
  it("lets Ditto's words stand only with the steps they were written for", () => {
    expect(nameStands(words, plan)).toBe(true)
    expect(nameStands(words, { ...plan, goal: "Write a poem." })).toBe(false)
    expect(sentenceStands(words, "Plans dinners.", [plan, send])).toBe(true)
    expect(sentenceStands(words, "Plans dinners.", [plan])).toBe(false)
  })

  it("takes an empty new step, spaces and a renamed input for no change", () => {
    const blank = { kind: "agentic", goal: " " }
    expect(
      sentenceStands(words, "Plans dinners.", [
        { ...plan, goal: "Plan dinners. " },
        send,
        blank,
      ])
    ).toBe(true)
    const reads = { name: "Look up", kind: "agentic", goal: "Use inputs.topic" }
    const known = rememberWords(noWords, { steps: [reads], sentences: [] })
    expect(nameStands(known, { ...reads, goal: "Use inputs.subject" })).toBe(
      true
    )
  })

  it("never doubts words it does not know", () => {
    expect(nameStands(words, { ...plan, name: "My dinners" })).toBe(true)
    expect(nameStands(words, { kind: "agentic", goal: "x" })).toBe(true)
    expect(nameStands(words, { ...plan, name: "constructor" })).toBe(true)
    expect(sentenceStands(words, "My own words.", [])).toBe(true)
  })

  it("leaves a person's words theirs when a draft hands them back", () => {
    const mine = { ...plan, name: "My dinners" }
    const after = rememberWords(
      words,
      {
        steps: [{ ...mine, goal: "Plan five dinners." }, send],
        sentences: ["My own words."],
      },
      { description: "My own words.", steps: [mine, send] }
    )
    expect(nameStands(after, { ...mine, goal: "Write a poem." })).toBe(true)
    expect(sentenceStands(after, "My own words.", [])).toBe(true)
  })

  it("knows a name by every step Ditto gave it to", () => {
    const five = { ...plan, goal: "Plan five dinners." }
    const after = rememberWords(words, { steps: [five], sentences: [] })
    expect(nameStands(after, five)).toBe(true)
    expect(nameStands(after, plan)).toBe(true)
  })
})
