import { describe, expect, it } from "vitest"
import {
  WELCOME_SUGGESTION_FALLBACKS,
  WelcomeSuggestionsResponseSchema,
} from "./welcomeSuggestions"

describe("WelcomeSuggestionsResponseSchema", () => {
  it("accepts exactly three concise suggestions", () => {
    expect(
      WelcomeSuggestionsResponseSchema.parse({
        suggestions: WELCOME_SUGGESTION_FALLBACKS,
      }).suggestions
    ).toHaveLength(3)
  })

  it("rejects partial and oversized responses so the query uses its fallback", () => {
    expect(
      WelcomeSuggestionsResponseSchema.safeParse({
        suggestions: WELCOME_SUGGESTION_FALLBACKS.slice(0, 2),
      }).success
    ).toBe(false)
    expect(
      WelcomeSuggestionsResponseSchema.safeParse({
        suggestions: [
          ...WELCOME_SUGGESTION_FALLBACKS.slice(0, 2),
          { label: "Too long", prompt: "x".repeat(141) },
        ],
      }).success
    ).toBe(false)
  })
})
