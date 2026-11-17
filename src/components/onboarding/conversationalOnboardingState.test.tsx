import { cleanup, render } from "@solidjs/testing-library"
import { createSignal, flush, Show } from "solid-js"
import { describe, expect, it, vi } from "vitest"
import {
  chatHeldForConsent,
  homeShowsDashboard,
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
  it("shows Home's dashboard only once consent is not owed", () => {
    // Today: the dashboard unless a chat draft is open.
    expect(homeShowsDashboard({ pendingThread: false, phase: null })).toBe(true)
    expect(homeShowsDashboard({ pendingThread: true, phase: null })).toBe(false)
    expect(homeShowsDashboard({ pendingThread: false, phase: "agreed" })).toBe(
      true
    )
    // Owed (first time or a newer version): always Ditto's chat, with the card.
    expect(homeShowsDashboard({ pendingThread: false, phase: "consent" })).toBe(
      false
    )
    expect(
      homeShowsDashboard({ pendingThread: false, phase: "reconsent" })
    ).toBe(false)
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
