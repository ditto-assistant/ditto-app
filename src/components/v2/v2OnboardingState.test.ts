import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  activateV2Onboarding,
  getV2OnboardingMemories,
  hasUnresolvedV2OnboardingCards,
  isV2OnboardingActive,
  resolveV2OnboardingCard,
  shouldActivateV2Onboarding,
} from "./v2OnboardingState"

const emptyMain = {
  uid: "fresh-user",
  isPersonalMain: true,
  surface: "chat",
  authPending: false,
  historyPending: false,
  historyError: false,
  messageCount: 0,
}

describe("V2 onboarding ChatFeed projection state", () => {
  beforeEach(() => {
    window.localStorage.clear()
    vi.useRealTimers()
  })

  it("activates only after real personal Main history loads empty", () => {
    expect(shouldActivateV2Onboarding(emptyMain)).toBe(true)
    expect(shouldActivateV2Onboarding({ ...emptyMain, messageCount: 1 })).toBe(
      false
    )
    expect(
      shouldActivateV2Onboarding({ ...emptyMain, historyPending: true })
    ).toBe(false)
    expect(
      shouldActivateV2Onboarding({ ...emptyMain, historyError: true })
    ).toBe(false)
    expect(
      shouldActivateV2Onboarding({ ...emptyMain, isPersonalMain: false })
    ).toBe(false)
  })

  it("creates stable, separate assistant bubbles followed by one deck row", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-08-05T12:00:00.000Z"))
    activateV2Onboarding("fresh-user")

    const first = getV2OnboardingMemories("fresh-user")
    const second = getV2OnboardingMemories("fresh-user")

    expect(first).toBe(second)
    expect(first).toHaveLength(5)
    expect(
      first.slice(0, 4).every((memory) => memory.source === "onboarding")
    ).toBe(true)
    expect(
      first.slice(0, 4).every((memory) => memory.output?.length === 1)
    ).toBe(true)
    expect(first[0]?.output?.[0]).toMatchObject({
      type: "text",
      content: "Welcome to Ditto!",
    })
    expect(first[4]?.output?.[0]?.toolCallResponse?.output).toContain(
      '"kind":"onboarding_setup"'
    )
    expect(new Set(first.map((memory) => memory.id)).size).toBe(first.length)
  })

  it("stays active beside later messages until every card is resolved", () => {
    activateV2Onboarding("fresh-user")
    expect(isV2OnboardingActive("fresh-user")).toBe(true)
    expect(hasUnresolvedV2OnboardingCards("fresh-user")).toBe(true)

    resolveV2OnboardingCard("fresh-user", "connect-chats", "completed")
    resolveV2OnboardingCard("fresh-user", "connect-agents", "dismissed")
    expect(hasUnresolvedV2OnboardingCards("fresh-user")).toBe(true)

    resolveV2OnboardingCard("fresh-user", "claim-handle", "completed")
    // Notification permission is an applicable setup step only in native iOS.
    expect(hasUnresolvedV2OnboardingCards("fresh-user")).toBe(false)
  })
})
