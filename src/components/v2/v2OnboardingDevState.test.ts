import { describe, expect, it } from "vitest"
import {
  buildV2OnboardingAgentPrompt,
  getV2OnboardingVisibleMessage,
  V2_ONBOARDING_PROMPT_MARKER,
} from "./v2OnboardingDevState"

describe("V2 onboarding live-agent prompts", () => {
  it("keeps the user-facing message separate from local orchestration", () => {
    const prompt = buildV2OnboardingAgentPrompt(
      "Hey Ditto, let’s get started.",
      "Show the welcome card."
    )

    expect(prompt).toContain(V2_ONBOARDING_PROMPT_MARKER)
    expect(prompt).toContain("Show the welcome card.")
    expect(getV2OnboardingVisibleMessage(prompt)).toBe(
      "Hey Ditto, let’s get started."
    )
  })

  it("does not reinterpret ordinary composer text", () => {
    expect(getV2OnboardingVisibleMessage("A normal user message")).toBeNull()
  })
})
