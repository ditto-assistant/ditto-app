import { describe, expect, it } from "vitest"
import {
  CONVERSATIONAL_ONBOARDING_STEPS,
  inConversationalOnboarding,
} from "./conversationalOnboarding"

const none = { exists: false, steps: {} }

describe("CONVERSATIONAL_ONBOARDING_STEPS", () => {
  it("is ids the setup record accepts: at most 20, ^[a-z0-9-]{1,40}$", () => {
    expect(CONVERSATIONAL_ONBOARDING_STEPS.length).toBeLessThanOrEqual(20)
    for (const id of CONVERSATIONAL_ONBOARDING_STEPS)
      expect(id).toMatch(/^[a-z0-9-]{1,40}$/)
    expect(CONVERSATIONAL_ONBOARDING_STEPS[0]).toBe("terms")
  })
})

describe("inConversationalOnboarding", () => {
  it("takes in an account that has never accepted any Terms version", () => {
    expect(
      inConversationalOnboarding({
        everAcceptedTerms: false,
        profile: none,
        finished: false,
      })
    ).toBe(true)
  })

  it("keeps an account that agreed in this flow until setup ends", () => {
    const agreed = { exists: true, steps: { terms: "completed" as const } }
    expect(
      inConversationalOnboarding({
        everAcceptedTerms: true,
        profile: agreed,
        finished: false,
      })
    ).toBe(true)
    expect(
      inConversationalOnboarding({
        everAcceptedTerms: true,
        profile: {
          exists: true,
          steps: { terms: "completed", inbox: "skipped", agents: "completed" },
        },
        finished: false,
      })
    ).toBe(true)
    // Completed or dismissed (here or in this browser): out.
    expect(
      inConversationalOnboarding({
        everAcceptedTerms: true,
        profile: agreed,
        finished: true,
      })
    ).toBe(false)
  })

  it("leaves established accounts out, whatever else wrote a record", () => {
    // Terms accepted earlier, no record at all.
    expect(
      inConversationalOnboarding({
        everAcceptedTerms: true,
        profile: none,
        finished: false,
      })
    ).toBe(false)
    // A visit with landing context opened a record with no steps.
    expect(
      inConversationalOnboarding({
        everAcceptedTerms: true,
        profile: { exists: true, steps: {} },
        finished: false,
      })
    ).toBe(false)
    // The retired multi-step setup, abandoned midway.
    expect(
      inConversationalOnboarding({
        everAcceptedTerms: true,
        profile: {
          exists: true,
          steps: { terms: "completed", role: "completed" },
        },
        finished: false,
      })
    ).toBe(false)
    // A paid-ad cross-tool setup belongs to /onboarding.
    expect(
      inConversationalOnboarding({
        everAcceptedTerms: true,
        profile: {
          exists: true,
          steps: { terms: "completed", "ct-connect": "skipped" },
        },
        finished: false,
      })
    ).toBe(false)
  })

  it("does not guess when the backend did not say", () => {
    expect(
      inConversationalOnboarding({
        everAcceptedTerms: undefined,
        profile: none,
        finished: false,
      })
    ).toBe(false)
  })
})
