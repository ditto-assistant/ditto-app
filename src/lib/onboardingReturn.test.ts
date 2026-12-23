import { beforeEach, describe, expect, it } from "vitest"
import {
  clearOnboardingReturn,
  setOnboardingReturn,
  takeOnboardingReturn,
} from "./onboardingReturn"

describe("onboarding OAuth return marker", () => {
  beforeEach(() => sessionStorage.clear())

  it("returns once to the onboarding step the trip started from", () => {
    setOnboardingReturn("/onboarding")
    expect(takeOnboardingReturn()).toBe("/onboarding")
    expect(takeOnboardingReturn()).toBe("")
  })

  it("returns to Ditto's chat for conversational onboarding (DITTO-2778)", () => {
    setOnboardingReturn("/")
    expect(takeOnboardingReturn()).toBe("/")
    expect(takeOnboardingReturn()).toBe("")
    // Only the chat home itself, not any path under it.
    setOnboardingReturn("/chat/abc")
    expect(takeOnboardingReturn()).toBe("")
  })

  it("only ever returns into onboarding", () => {
    setOnboardingReturn("/settings/apps")
    expect(takeOnboardingReturn()).toBe("")
    setOnboardingReturn("https://evil.example/onboarding")
    expect(takeOnboardingReturn()).toBe("")
  })

  it("expires, so a later Settings trip is never hijacked", () => {
    setOnboardingReturn("/onboarding")
    expect(takeOnboardingReturn(Date.now() + 16 * 60_000)).toBe("")
  })

  it("can be cleared when setup ends", () => {
    setOnboardingReturn("/onboarding")
    clearOnboardingReturn()
    expect(takeOnboardingReturn()).toBe("")
  })
})
