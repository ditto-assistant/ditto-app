import { describe, expect, it } from "vitest"
import {
  buildDictationWrapUpSteps,
  computeWrapUpStepIntervalMs,
} from "./wrapUpReveal"

describe("wrapUpReveal", () => {
  it("returns empty steps when displayed text already equals final text", () => {
    expect(buildDictationWrapUpSteps("Hello world.", "Hello world.")).toEqual(
      []
    )
  })

  it("reveals trailing words smoothly after a shared prefix", () => {
    const steps = buildDictationWrapUpSteps(
      "Testing, 1, 2,",
      "Testing, 1, 2, 3, testing."
    )
    expect(steps).toEqual(["Testing, 1, 2, 3,", "Testing, 1, 2, 3, testing."])
  })

  it("re-aligns on a word boundary when the final commit revises the last word", () => {
    const steps = buildDictationWrapUpSteps(
      "Hello wor",
      "Hello world how are you?"
    )
    expect(steps).toEqual([
      "Hello world",
      "Hello world how",
      "Hello world how are",
      "Hello world how are you?",
    ])
  })

  it("caps long fallback transcripts to at most 12 steps ending in exact finalText", () => {
    const longFinal = Array.from({ length: 30 }, (_, i) => `word${i + 1}`).join(
      " "
    )
    const steps = buildDictationWrapUpSteps("", longFinal)
    expect(steps.length).toBeGreaterThan(1)
    expect(steps.length).toBeLessThanOrEqual(12)
    expect(steps.at(-1)).toBe(longFinal)
  })

  it("computes bounded step intervals for smooth wrap-up timing", () => {
    expect(computeWrapUpStepIntervalMs(1)).toBe(0)
    expect(computeWrapUpStepIntervalMs(3)).toBe(55)
    expect(computeWrapUpStepIntervalMs(12)).toBe(30)
  })
})
