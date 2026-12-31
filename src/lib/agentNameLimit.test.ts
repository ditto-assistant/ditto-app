import { describe, expect, it } from "vitest"
import { agentNameInSentence, agentNameTooLong } from "./agentNameLimit"

describe("agent name length", () => {
  it("accepts 100 characters and refuses 101, counting an emoji as one", () => {
    expect(agentNameTooLong("a".repeat(100))).toBe(false)
    expect(agentNameTooLong("😀".repeat(100))).toBe(false)
    expect(agentNameTooLong(`  ${"a".repeat(100)}  `)).toBe(false)
    expect(agentNameTooLong("a".repeat(101))).toBe(true)
  })

  it("cuts only long names in a sentence, never through an emoji", () => {
    expect(agentNameInSentence("Research agent")).toBe("Research agent")
    expect(agentNameInSentence("a".repeat(60))).toBe("a".repeat(60))
    expect(agentNameInSentence("a".repeat(500))).toBe(`${"a".repeat(59)}…`)
    expect(agentNameInSentence("😀".repeat(500))).toBe(`${"😀".repeat(59)}…`)
  })
})
