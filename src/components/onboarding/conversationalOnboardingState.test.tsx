import { cleanup, render } from "@solidjs/testing-library"
import { createSignal, flush, Show } from "solid-js"
import { describe, expect, it, vi } from "vitest"
import {
  chatHeldForConsent,
  homeSurfaceView,
  markWelcomeOnScreen,
  setConversationalOnboarding,
  useConversationalOnboarding,
  welcomeOnScreen,
} from "./conversationalOnboardingState"

const auth = vi.hoisted(() => ({ uid: "u1" }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: auth.uid }) }),
}))

describe("conversationalOnboardingState", () => {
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
    setConversationalOnboarding({ uid: "u1", phase: "consent" })
    flush()
    expect(read()).toBe("consent")
    setConversationalOnboarding({ uid: "someone-else", phase: "agreed" })
    flush()
    expect(read()).toBeNull()
    setConversationalOnboarding(null)
    flush()
    expect(read()).toBeNull()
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
    setConversationalOnboarding({ uid: "u1", phase: "consent" })
    flush()
    expect(chatHeldForConsent()).toBe(true)
    setConversationalOnboarding({ uid: "u1", phase: "reconsent" })
    flush()
    expect(chatHeldForConsent()).toBe(true)
    setConversationalOnboarding({ uid: "u1", phase: "agreed" })
    flush()
    expect(chatHeldForConsent()).toBe(false)
    setConversationalOnboarding(null)
    flush()
    expect(chatHeldForConsent()).toBe(false)
  })
})
