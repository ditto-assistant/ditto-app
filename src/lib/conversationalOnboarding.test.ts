import { describe, expect, it } from "vitest"
import {
  CONVERSATIONAL_ONBOARDING_MARKER,
  CONVERSATIONAL_ONBOARDING_STEPS,
  inConversationalOnboarding,
  SETUP_STALE_AFTER_MS,
  setupStale,
} from "./conversationalOnboarding"

const none = { exists: false, steps: {} }

describe("CONVERSATIONAL_ONBOARDING_STEPS", () => {
  it("is ids the setup record accepts: at most 20, ^[a-z0-9-]{1,40}$", () => {
    expect(CONVERSATIONAL_ONBOARDING_STEPS.length).toBeLessThanOrEqual(20)
    for (const id of CONVERSATIONAL_ONBOARDING_STEPS)
      expect(id).toMatch(/^[a-z0-9-]{1,40}$/)
    expect(CONVERSATIONAL_ONBOARDING_STEPS[0]).toBe("terms")
    expect(CONVERSATIONAL_ONBOARDING_MARKER).toMatch(/^[a-z0-9-]{1,40}$/)
    expect(CONVERSATIONAL_ONBOARDING_STEPS).not.toContain(
      CONVERSATIONAL_ONBOARDING_MARKER
    )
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
    const agreed = {
      exists: true,
      steps: {
        terms: "completed" as const,
        "chat-consent": "completed" as const,
      },
    }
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
          steps: { ...agreed.steps, inbox: "skipped", agents: "completed" },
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

  it("leaves out a terms-only record the retired /onboarding setup left", () => {
    // That screen wrote `terms` before its later steps; closing the tab
    // there leaves exactly this. Without the flow's marker it is not ours.
    expect(
      inConversationalOnboarding({
        everAcceptedTerms: true,
        profile: { exists: true, steps: { terms: "completed" } },
        finished: false,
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

describe("setupStale (DITTO-2985)", () => {
  const now = Date.parse("2026-11-18T12:00:00Z")
  const hoursAgo = (h: number) => new Date(now - h * 3600_000).toISOString()

  it("lets go of a setup started more than a day ago, not before", () => {
    expect(
      setupStale({ startedAt: hoursAgo(25), termsAcceptedAt: null, now })
    ).toBe(true)
    expect(
      setupStale({ startedAt: hoursAgo(23), termsAcceptedAt: null, now })
    ).toBe(false)
    expect(
      setupStale({
        startedAt: new Date(now - SETUP_STALE_AFTER_MS).toISOString(),
        termsAcceptedAt: null,
        now,
      })
    ).toBe(false)
  })

  it("starts the clock at the later of the record and the consent", () => {
    // A record a visit created weeks ago never cuts a fresh setup short.
    expect(
      setupStale({
        startedAt: hoursAgo(24 * 30),
        termsAcceptedAt: hoursAgo(1),
        now,
      })
    ).toBe(false)
    expect(
      setupStale({
        startedAt: hoursAgo(1),
        termsAcceptedAt: hoursAgo(48),
        now,
      })
    ).toBe(false)
  })

  it("never calls an unknown start stale", () => {
    expect(setupStale({ startedAt: null, termsAcceptedAt: null, now })).toBe(
      false
    )
    expect(
      setupStale({ startedAt: "not a date", termsAcceptedAt: undefined, now })
    ).toBe(false)
  })

  it("drops a stale setup from the flow, but never the consent card", () => {
    const inFlow = {
      exists: true,
      steps: { [CONVERSATIONAL_ONBOARDING_MARKER]: "completed" as const },
    }
    expect(
      inConversationalOnboarding({
        everAcceptedTerms: true,
        profile: inFlow,
        finished: false,
        stale: true,
      })
    ).toBe(false)
    expect(
      inConversationalOnboarding({
        everAcceptedTerms: true,
        profile: inFlow,
        finished: false,
        stale: false,
      })
    ).toBe(true)
    // Never agreed: the consent card is the way in, not a trap.
    expect(
      inConversationalOnboarding({
        everAcceptedTerms: false,
        profile: inFlow,
        finished: false,
        stale: true,
      })
    ).toBe(true)
  })
})
