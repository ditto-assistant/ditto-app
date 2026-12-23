import { cleanup, render } from "@solidjs/testing-library"
import { createSignal, flush, Show } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  chatHeldForConsent,
  claimOnboardingGate,
  markWelcomeOnScreen,
  noteOnboardingGateSettled,
  publishShellGateOutcome,
  publishTermsSendHold,
  resolveShellOnboardingGate,
  setConversationalOnboarding,
  useConversationalOnboarding,
  useShellChrome,
  useShellOnboardingGate,
  welcomeOnScreen,
} from "./conversationalOnboardingState"

const auth = vi.hoisted(() => ({ uid: "u1" }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: auth.uid }) }),
}))

describe("conversationalOnboardingState", () => {
  beforeEach(() => {
    setConversationalOnboarding(null, { teardown: true })
    noteOnboardingGateSettled("u1", false)
    flush()
    localStorage.clear()
  })

  it("counts the welcome on screen for exactly as long as it is mounted", () => {
    cleanup()
    flush()
    expect(welcomeOnScreen()).toBe(false)
    const Welcome = () => {
      markWelcomeOnScreen()
      return null
    }
    const [shown, setShown] = createSignal(true)
    render(() => (
      <Show when={shown()}>
        <Welcome />
        <Welcome />
      </Show>
    ))
    flush()
    expect(welcomeOnScreen()).toBe(true)
    setShown(false)
    flush()
    expect(welcomeOnScreen()).toBe(false)
  })

  it("answers only for the signed-in account", () => {
    let read: () => unknown = () => undefined
    render(() => {
      read = useConversationalOnboarding()
      return null
    })
    setConversationalOnboarding({ uid: "u1", stage: "consent" })
    flush()
    expect(read()).toBe("consent")
    setConversationalOnboarding({ uid: "u1", stage: "connect" })
    flush()
    expect(read()).toBe("agreed")
    setConversationalOnboarding({ uid: "someone-else", stage: "chat" })
    flush()
    expect(read()).toBeNull()
    setConversationalOnboarding(null)
    flush()
    expect(read()).toBeNull()
  })

  it("reveals chrome stage by stage and marks only what just appeared", () => {
    vi.useFakeTimers()
    try {
      let chrome: ReturnType<typeof useShellChrome> | undefined
      render(() => {
        chrome = useShellChrome()
        return null
      })
      setConversationalOnboarding({ uid: "u1", stage: "consent" })
      flush()
      expect(chrome!.shows("sidebar")).toBe(false)
      expect(chrome!.shows("notifications")).toBe(false)
      setConversationalOnboarding({ uid: "u1", stage: "connect" })
      flush()
      expect(chrome!.shows("sidebar")).toBe(true)
      expect(chrome!.revealing("sidebar")).toBe(true)
      expect(chrome!.shows("workspace")).toBe(false)
      vi.advanceTimersByTime(1000)
      flush()
      expect(chrome!.revealing("sidebar")).toBe(false)
      // Setup over: Personal Space comes back, and only it is new.
      setConversationalOnboarding(null)
      flush()
      expect(chrome!.shows("workspace")).toBe(true)
      expect(chrome!.revealing("workspace")).toBe(true)
      expect(chrome!.revealing("sidebar")).toBe(false)
    } finally {
      // Let the reveal mark clear before real timers return, so it cannot
      // leak into the next test.
      vi.advanceTimersByTime(1000)
      flush()
      vi.useRealTimers()
    }
  })

  it("shows all chrome to an account that is not in the flow", () => {
    let chrome: ReturnType<typeof useShellChrome> | undefined
    render(() => {
      chrome = useShellChrome()
      return null
    })
    setConversationalOnboarding(null)
    flush()
    for (const piece of [
      "sidebar",
      "navigation",
      "tools",
      "workspace",
      "notifications",
      "chat-tools",
    ] as const)
      expect(chrome!.shows(piece)).toBe(true)
  })

  it("does not reveal setup-only chrome when the controller unmounts", () => {
    let chrome: ReturnType<typeof useShellChrome> | undefined
    render(() => {
      chrome = useShellChrome()
      return null
    })
    setConversationalOnboarding({ uid: "u1", stage: "connect" })
    flush()
    // Sign-out or an account switch, mid-setup: not completion.
    setConversationalOnboarding(null, { teardown: true })
    flush()
    expect(chrome!.revealing("workspace")).toBe(false)
    expect(chrome!.revealingList()).toBe("")
  })

  it("keeps the last stage until the gate decides, so a reload never flashes all chrome", () => {
    setConversationalOnboarding({ uid: "u1", stage: "chat" })
    flush()
    // A reload: the controller has not published yet, the gate has not
    // decided; this browser's last stage stands in.
    setConversationalOnboarding(null, { teardown: true })
    noteOnboardingGateSettled("someone-else", false)
    flush()
    let chrome: ReturnType<typeof useShellChrome> | undefined
    render(() => {
      chrome = useShellChrome()
      return null
    })
    expect(chrome!.shows("sidebar")).toBe(false)
    expect(chrome!.shows("notifications")).toBe(true)
    // The gate finds the account is no longer in the flow: all chrome.
    noteOnboardingGateSettled("u1", false)
    flush()
    expect(chrome!.shows("sidebar")).toBe(true)
    expect(localStorage.getItem("ditto:onboarding-stage:u1")).toBeNull()
  })

  it("asks an account owing a newer Terms version with all of its chrome", () => {
    let chrome: ReturnType<typeof useShellChrome> | undefined
    let phase: () => unknown = () => undefined
    render(() => {
      chrome = useShellChrome()
      phase = useConversationalOnboarding()
      return null
    })
    setConversationalOnboarding({ uid: "u1", reconsent: true })
    flush()
    expect(phase()).toBe("reconsent")
    for (const piece of [
      "sidebar",
      "navigation",
      "tools",
      "workspace",
    ] as const)
      expect(chrome!.shows(piece)).toBe(true)
    setConversationalOnboarding(null)
    flush()
    expect(phase()).toBeNull()
    expect(chrome!.revealingList()).toBe("")
  })
})

describe("consent before anything is sent (DITTO-2776)", () => {
  it("holds every send exactly while the card is waiting", () => {
    expect(chatHeldForConsent()).toBe(false)
    setConversationalOnboarding({ uid: "u1", stage: "consent" })
    flush()
    expect(chatHeldForConsent()).toBe(true)
    setConversationalOnboarding({ uid: "u1", reconsent: true })
    flush()
    expect(chatHeldForConsent()).toBe(true)
    setConversationalOnboarding({ uid: "u1", stage: "chat" })
    flush()
    expect(chatHeldForConsent()).toBe(false)
    setConversationalOnboarding(null)
    flush()
    expect(chatHeldForConsent()).toBe(false)
  })
})

describe("resolveShellOnboardingGate & useShellOnboardingGate", () => {
  const base = {
    gateMounted: true,
    uid: "u1" as string | undefined,
    gateOutcome: undefined as "open" | "modal" | "redirecting" | undefined,
    terms: "unknown" as const,
    termsAcceptedSync: false,
    termsError: false,
    consentedHint: false,
    latchedOpen: false,
  }

  it("holds an unconfirmed account while Terms and onboarding are resolving", () => {
    expect(resolveShellOnboardingGate(base)).toBe("wait")
    expect(resolveShellOnboardingGate({ ...base, terms: "owed" })).toBe("wait")
    expect(resolveShellOnboardingGate({ ...base, uid: undefined })).toBe("wait")
  })

  it("opens immediately for returning consented accounts or when the gate is not mounted", () => {
    expect(resolveShellOnboardingGate({ ...base, gateMounted: false })).toBe(
      "open"
    )
    expect(resolveShellOnboardingGate({ ...base, terms: "accepted" })).toBe(
      "open"
    )
    expect(
      resolveShellOnboardingGate({ ...base, termsAcceptedSync: true })
    ).toBe("open")
    expect(resolveShellOnboardingGate({ ...base, consentedHint: true })).toBe(
      "open"
    )
    // Authoritative owed overrides a stale local hint before the gate decides.
    expect(
      resolveShellOnboardingGate({
        ...base,
        terms: "owed",
        consentedHint: true,
      })
    ).toBe("wait")
  })

  it("opens on Terms error, respects settled gate outcomes, and latches same-uid open across refetches", () => {
    expect(resolveShellOnboardingGate({ ...base, terms: "error" })).toBe("open")
    expect(resolveShellOnboardingGate({ ...base, termsError: true })).toBe(
      "open"
    )
    expect(resolveShellOnboardingGate({ ...base, gateOutcome: "modal" })).toBe(
      "modal"
    )
    expect(
      resolveShellOnboardingGate({ ...base, gateOutcome: "redirecting" })
    ).toBe("redirecting")
    expect(resolveShellOnboardingGate({ ...base, latchedOpen: true })).toBe(
      "open"
    )
  })

  it("resets the latch on account switch and keeps same-uid open through a Terms refetch", () => {
    auth.uid = "u1"
    const [currentUid, setCurrentUid] = createSignal("u1")
    let gate: () => string = () => ""
    let owner = 0
    const view = render(() => {
      owner = claimOnboardingGate()
      gate = useShellOnboardingGate({
        termsAccepted: () => currentUid() === "u1" && false,
      })
      return null
    })
    flush()
    expect(gate()).toBe("wait")

    publishTermsSendHold({ uid: "u1", terms: "accepted" })
    flush()
    expect(gate()).toBe("open")

    // Refetch clears Terms back to unknown for the same uid: stays open.
    publishTermsSendHold({ uid: "u1", terms: "unknown" })
    flush()
    expect(gate()).toBe("open")

    // Switching to another unconfirmed account holds again until decided.
    auth.uid = "u2"
    setCurrentUid("u2")
    publishTermsSendHold({ uid: "u2", terms: "owed" })
    flush()
    expect(gate()).toBe("wait")

    publishShellGateOutcome(owner, "u2", "open")
    flush()
    expect(gate()).toBe("open")

    publishTermsSendHold(null)
    auth.uid = "u1"
    view.unmount()
    flush()
  })
})
