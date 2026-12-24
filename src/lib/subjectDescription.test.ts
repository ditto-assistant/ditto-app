import { describe, expect, it } from "vitest"

import { displaySubjectDescription } from "./subjectDescription"

describe("displaySubjectDescription", () => {
  it("shows the first note of pending joined context", () => {
    expect(
      displaySubjectDescription(
        "Person who made an unidentifiable confirmation in French | Omar: Person involved in a brief conversational check-in"
      )
    ).toBe("Person who made an unidentifiable confirmation in French")
  })

  it("leaves a refined description unchanged", () => {
    expect(
      displaySubjectDescription("  Weekend hikes in the foothills. ")
    ).toBe("Weekend hikes in the foothills.")
  })

  it("falls back to the next note when the first is empty", () => {
    expect(
      displaySubjectDescription(" | Voice transcripts: Ambiguous records")
    ).toBe("Voice transcripts: Ambiguous records")
  })

  it("returns empty for a missing description", () => {
    expect(displaySubjectDescription(undefined)).toBe("")
    expect(displaySubjectDescription(null)).toBe("")
  })
})
