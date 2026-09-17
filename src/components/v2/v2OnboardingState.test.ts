import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  activateV2Onboarding,
  getV2OnboardingMemories,
  hasUnfinishedV2OnboardingWork,
  hasUnresolvedV2OnboardingCards,
  isV2OnboardingActive,
  isV2OnboardingPersonalMain,
  isV2OnboardingPreviewRequested,
  resolveV2OnboardingCard,
  resumeV2Onboarding,
  shouldActivateV2Onboarding,
  skipRemainingV2OnboardingCards,
  v2OnboardingCardResolution,
  v2OnboardingOwnsHandlePrompt,
  v2OnboardingTaskCardIDs,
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

const setSearch = (search: string) =>
  window.history.replaceState(null, "", `/${search}`)

describe("V2 onboarding ChatFeed projection state", () => {
  beforeEach(() => {
    window.localStorage.clear()
    setSearch("")
    vi.useRealTimers()
  })

  afterEach(() => {
    setSearch("")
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

  it.each(["", "main"])(
    "does not activate empty Main onboarding over a pending agent chat in graph '%s'",
    (graph) => {
      const pendingMain = isV2OnboardingPersonalMain(null, graph, true)
      expect(pendingMain).toBe(false)
      expect(
        shouldActivateV2Onboarding({
          ...emptyMain,
          isPersonalMain: pendingMain,
          surface: "new-chat",
        })
      ).toBe(false)

      // Opening Main explicitly restores normal fresh-account onboarding.
      expect(
        shouldActivateV2Onboarding({
          ...emptyMain,
          isPersonalMain: isV2OnboardingPersonalMain(null, graph, false),
          surface: "chat",
        })
      ).toBe(true)
    }
  )

  it("never redirects the agent directory into empty Main onboarding", () => {
    expect(
      shouldActivateV2Onboarding({ ...emptyMain, surface: "new-chat" })
    ).toBe(false)
    activateV2Onboarding(emptyMain.uid)
    skipRemainingV2OnboardingCards(emptyMain.uid)
    expect(
      shouldActivateV2Onboarding({ ...emptyMain, surface: "new-chat" })
    ).toBe(false)
  })

  it("keeps onboarding out of existing child chats and other Spaces", () => {
    expect(isV2OnboardingPersonalMain("research-chat", "", false)).toBe(false)
    expect(isV2OnboardingPersonalMain(null, "app_research_owner", false)).toBe(
      false
    )
  })

  it("opens for review on a preview build without faking any progress", () => {
    const establishedMain = { ...emptyMain, messageCount: 42 }
    expect(shouldActivateV2Onboarding(establishedMain)).toBe(false)

    setSearch("?onboarding=preview")
    expect(isV2OnboardingPreviewRequested()).toBe(true)
    // History is no longer the gate, but everything else still is: the deck
    // belongs on a personal Main conversation and nowhere else.
    expect(shouldActivateV2Onboarding(establishedMain)).toBe(true)
    expect(
      shouldActivateV2Onboarding({ ...establishedMain, isPersonalMain: false })
    ).toBe(false)
    expect(
      shouldActivateV2Onboarding({ ...establishedMain, surface: "files" })
    ).toBe(false)
    expect(
      shouldActivateV2Onboarding({ ...establishedMain, authPending: true })
    ).toBe(false)
  })

  it("resets the deck once per reviewer, not once per activation pass", () => {
    setSearch("?onboarding=preview")
    activateV2Onboarding("preview-user")
    resolveV2OnboardingCard("preview-user", "connect-chats", "skipped")

    // The activation effect re-runs; a reset on every pass would erase the
    // reviewer's answer as fast as they gave it.
    activateV2Onboarding("preview-user")
    expect(v2OnboardingCardResolution("preview-user", "connect-chats")).toBe(
      "skipped"
    )
  })

  it("creates stable, separate assistant bubbles followed by one deck row", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-08-05T12:00:00.000Z"))
    activateV2Onboarding("fresh-user")

    const first = getV2OnboardingMemories("fresh-user")
    const second = getV2OnboardingMemories("fresh-user")

    expect(first).toBe(second)
    expect(first).toHaveLength(3)
    expect(
      first.slice(0, 2).every((memory) => memory.source === "onboarding")
    ).toBe(true)
    expect(
      first.slice(0, 2).every((memory) => memory.output?.length === 1)
    ).toBe(true)
    expect(first[0]?.output?.[0]).toMatchObject({
      type: "text",
      content: "Welcome to Ditto!",
    })
    expect(first[2]?.output?.[0]?.toolCallResponse?.output).toContain(
      '"kind":"onboarding_setup"'
    )
    expect(new Set(first.map((memory) => memory.id)).size).toBe(first.length)
  })

  it("keeps the closing card unresolved until the deck is actually closed", () => {
    activateV2Onboarding("fresh-user")
    expect(isV2OnboardingActive("fresh-user")).toBe(true)
    expect(hasUnresolvedV2OnboardingCards("fresh-user")).toBe(true)

    for (const cardID of v2OnboardingTaskCardIDs()) {
      resolveV2OnboardingCard("fresh-user", cardID, "completed")
    }
    // Every task is answered, but the summary card has not been closed yet, so
    // the deck must stay on screen to deliver the completion moment.
    expect(hasUnresolvedV2OnboardingCards("fresh-user")).toBe(true)

    resolveV2OnboardingCard("fresh-user", "setup-complete", "completed")
    expect(hasUnresolvedV2OnboardingCards("fresh-user")).toBe(false)
  })

  it("treats skipping as recoverable and completion as final", () => {
    activateV2Onboarding("fresh-user")
    resolveV2OnboardingCard("fresh-user", "connect-chats", "completed")
    skipRemainingV2OnboardingCards("fresh-user")

    expect(hasUnresolvedV2OnboardingCards("fresh-user")).toBe(false)
    expect(hasUnfinishedV2OnboardingWork("fresh-user")).toBe(true)

    resumeV2Onboarding("fresh-user")

    expect(v2OnboardingCardResolution("fresh-user", "connect-chats")).toBe(
      "completed"
    )
    expect(
      v2OnboardingCardResolution("fresh-user", "claim-handle")
    ).toBeUndefined()
    expect(hasUnfinishedV2OnboardingWork("fresh-user")).toBe(false)
    expect(hasUnresolvedV2OnboardingCards("fresh-user")).toBe(true)
  })

  it("keeps the modal handle prompt away until the deck stops asking", () => {
    expect(v2OnboardingOwnsHandlePrompt("fresh-user")).toBe(false)

    activateV2Onboarding("fresh-user")
    expect(v2OnboardingOwnsHandlePrompt("fresh-user")).toBe(true)

    // Declining the card is still an answer: a modal must not re-ask.
    resolveV2OnboardingCard("fresh-user", "claim-handle", "skipped")
    expect(v2OnboardingOwnsHandlePrompt("fresh-user")).toBe(true)

    resolveV2OnboardingCard("fresh-user", "claim-handle", "completed")
    expect(v2OnboardingOwnsHandlePrompt("fresh-user")).toBe(false)
  })

  it("reports no unfinished work for an account that completed every card", () => {
    activateV2Onboarding("fresh-user")
    for (const cardID of v2OnboardingTaskCardIDs()) {
      resolveV2OnboardingCard("fresh-user", cardID, "completed")
    }
    resolveV2OnboardingCard("fresh-user", "setup-complete", "completed")

    expect(hasUnfinishedV2OnboardingWork("fresh-user")).toBe(false)
  })

  it("ignores stored resolutions written by an older deck vocabulary", () => {
    window.localStorage.setItem(
      "ditto.v2.onboarding.v2.fresh-user",
      JSON.stringify({
        active: true,
        activatedAt: 1,
        resolutions: { "connect-chats": "dismissed" },
      })
    )

    expect(
      v2OnboardingCardResolution("fresh-user", "connect-chats")
    ).toBeUndefined()
    expect(hasUnresolvedV2OnboardingCards("fresh-user")).toBe(true)
  })
})
