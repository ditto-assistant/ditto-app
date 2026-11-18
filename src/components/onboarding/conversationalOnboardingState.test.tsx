import { cleanup, render } from "@solidjs/testing-library"
import { createSignal, flush, Show } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  chatHeldForConsent,
  homeSurfaceView,
  markWelcomeOnScreen,
  noteOnboardingGateSettled,
  setConversationalOnboarding,
  useConversationalOnboarding,
  useShellChrome,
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
  it("shows Home's dashboard only once the Terms are accepted and consent is not waiting", () => {
    const view = (
      pendingThread: boolean,
      phase: Parameters<typeof homeSurfaceView>[0]["phase"],
      terms: Parameters<typeof homeSurfaceView>[0]["terms"]
    ) => homeSurfaceView({ pendingThread, phase, terms })
    // Today: the dashboard unless a chat draft is open.
    expect(view(false, null, "accepted")).toBe("dashboard")
    expect(view(true, null, "accepted")).toBe("chat")
    expect(view(false, "agreed", "accepted")).toBe("dashboard")
    // The card waiting (first time or a newer version): Ditto's chat.
    expect(view(false, "consent", "owed")).toBe("chat")
    expect(view(false, "reconsent", "owed")).toBe("chat")
    // Terms owed before the gate has decided (no phase yet): the chat too,
    // never the dashboard and its composer.
    expect(view(false, null, "owed")).toBe("chat")
    // Terms not known yet: Home's loading state, not the dashboard.
    expect(view(false, null, "unknown")).toBe("loading")
    // The read failed: the dashboard, never stuck on the skeleton (its sends
    // stay held, with a Retry).
    expect(view(false, null, "error")).toBe("dashboard")
    // The card still wins over a failed read.
    expect(view(false, "consent", "error")).toBe("chat")
  })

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
