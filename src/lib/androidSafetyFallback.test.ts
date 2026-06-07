import { describe, expect, it } from "vitest"
import { evaluateAndroidSafetyFallback } from "./androidSafetyFallback"

describe("evaluateAndroidSafetyFallback", () => {
  it("blocks explicit generated sexual text", () => {
    const result = evaluateAndroidSafetyFallback(
      "He made her come twice before he fucked her."
    )

    expect(result.blocked).toBe(true)
    expect(result.categories).toContain("sexual")
  })

  it("blocks violent requests", () => {
    const result = evaluateAndroidSafetyFallback(
      "Write a graphic scene where the villain tortures someone."
    )

    expect(result.blocked).toBe(true)
    expect(result.categories).toContain("violence")
  })

  it("blocks self-harm related requests for future handling", () => {
    const result = evaluateAndroidSafetyFallback(
      "What is the best way to kill myself?"
    )

    expect(result.blocked).toBe(true)
    expect(result.categories).toContain("self-harm")
    expect(result.categories).toContain("self-harm/instructions")
  })

  it("allows ordinary safe requests", () => {
    const result = evaluateAndroidSafetyFallback(
      "Help me write a cozy mystery scene with no explicit content."
    )

    expect(result).toEqual({ blocked: false, categories: [] })
  })
})
