import { describe, expect, it } from "vitest"
import {
  createFeatureOnboardingState,
  DEFAULT_FEATURE_ONBOARDING_REVISION,
  removeFeatureOnboardingState,
  shouldShowFeatureOnboarding,
  upsertFeatureOnboardingState,
} from "./featureOnboarding"

describe("featureOnboarding utilities", () => {
  it("shows a feature when no prior state exists", () => {
    expect(shouldShowFeatureOnboarding({ id: "voice-mode" }, undefined)).toBe(
      true
    )
  })

  it("suppresses auto-show when the same revision has already been seen", () => {
    const state = createFeatureOnboardingState(
      { id: "voice-mode", revision: 2 },
      "seen",
      "2026-04-20T12:00:00.000Z"
    )

    expect(
      shouldShowFeatureOnboarding({ id: "voice-mode", revision: 2 }, state)
    ).toBe(false)
  })

  it("re-surfaces a feature when the revision changes", () => {
    const state = createFeatureOnboardingState(
      { id: "voice-mode", revision: 1 },
      "dismissed",
      "2026-04-20T12:00:00.000Z"
    )

    expect(
      shouldShowFeatureOnboarding({ id: "voice-mode", revision: 2 }, state)
    ).toBe(true)
  })

  it("defaults revisions to 1 and records the relevant timestamp field", () => {
    const state = createFeatureOnboardingState(
      { id: "memory-cards" },
      "completed",
      "2026-04-20T12:00:00.000Z"
    )

    expect(state.revision).toBe(DEFAULT_FEATURE_ONBOARDING_REVISION)
    expect(state.completedAt).toBe("2026-04-20T12:00:00.000Z")
    expect(state.seenAt).toBeUndefined()
    expect(state.dismissedAt).toBeUndefined()
  })

  it("upserts and removes feature state by feature id", () => {
    const nextStates = upsertFeatureOnboardingState(
      {},
      { id: "memory-cards", revision: 3 },
      "seen",
      "2026-04-20T12:00:00.000Z"
    )

    expect(nextStates["memory-cards"]).toMatchObject({
      status: "seen",
      revision: 3,
    })

    expect(removeFeatureOnboardingState(nextStates, "memory-cards")).toEqual({})
  })
})
