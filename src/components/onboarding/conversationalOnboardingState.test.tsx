import { cleanup, render } from "@solidjs/testing-library"
import { createSignal, flush, Show } from "solid-js"
import { describe, expect, it, vi } from "vitest"
import {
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
