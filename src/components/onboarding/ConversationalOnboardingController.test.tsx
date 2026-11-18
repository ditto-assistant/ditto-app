import { render } from "@solidjs/testing-library"
import { createRoot, createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { OnboardingStepResolution } from "@/api/onboardingProfile"
import { requestSettings } from "@/hooks/useHomeScreen"
import { setupAside } from "@/lib/setupAside"
import { setTestFlags } from "@/test/featureFlags"
import ConversationalOnboardingController from "./ConversationalOnboardingController"
import {
  claimSetupSteps,
  clearSetupSteps,
  markWelcomeOnScreen,
  publishSetupSteps,
  useSetupSteps,
} from "./conversationalOnboardingState"

const toast = vi.hoisted(() =>
  Object.assign(vi.fn(), { dismiss: vi.fn(), error: vi.fn() })
)
vi.mock("@/lib/toast", () => ({ toast }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/hooks/useAIDataConsent", () => ({
  useAIDataConsent: () => ({ isLoading: () => false, hasAccepted: () => true }),
}))
vi.mock("@/hooks/useOnboardingProfile", () => ({
  usePatchOnboardingProfile: () => ({ mutate: vi.fn(async () => ({})) }),
}))
// The setup chat's keys card ships behind inbox_first_setup.
vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openNewChat: vi.fn(),
    openMainAgent: vi.fn(),
  }),
}))

type Steps = Readonly<Record<string, OnboardingStepResolution>>

describe("ConversationalOnboardingController in the setup chat (DITTO-2778)", () => {
  const [steps, setSteps] = createSignal<Steps>({ terms: "completed" })
  // The setup chat itself, as HomeSurface marks it while it is on screen.
  const SetupChat = () => {
    markWelcomeOnScreen()
    return null
  }
  const mount = (options: { chatOnScreen?: boolean } = {}) =>
    render(() => (
      <>
        <ConversationalOnboardingController
          uid="u1"
          mode="onboarding"
          termsAccepted={() => true}
          setupFinished={() => false}
          steps={steps}
        />
        {options.chatOnScreen === false ? null : <SetupChat />}
      </>
    ))
  beforeEach(() => {
    toast.mockClear()
    setSteps({ terms: "completed" })
    setTestFlags({ inbox_first_setup: true })
    flush()
  })
  afterEach(() => {
    setTestFlags({})
    flush()
  })

  it("gives every held request the notice while the setup chat is off", () => {
    // As before the setup chat: no keys card to answer with.
    setTestFlags({})
    const view = mount()
    flush()
    requestSettings("models")
    flush()
    expect(setupAside()).toBeNull()
    expect(toast).toHaveBeenCalledOnce()
    view.unmount()
    flush()
  })

  it("answers a held request for the provider keys with the chat's own card", () => {
    const view = mount()
    flush()
    requestSettings("models")
    flush()
    expect(setupAside()?.kind).toBe("provider-keys")
    expect(toast).not.toHaveBeenCalled()
    // Asked again: the same card, brought back into view.
    const first = setupAside()!.request
    requestSettings("models")
    flush()
    expect(setupAside()!.request).toBeGreaterThan(first)
    // Anything else is told when Settings opens.
    requestSettings("apps")
    flush()
    expect(toast).toHaveBeenCalledOnce()
    // Setup's end (here, the controller leaving) puts the card away.
    view.unmount()
    flush()
    expect(setupAside()).toBeNull()
  })

  it("gives the notice when the setup chat is not on screen", () => {
    const view = mount({ chatOnScreen: false })
    flush()
    requestSettings("models")
    flush()
    expect(setupAside()).toBeNull()
    expect(toast).toHaveBeenCalledOnce()
    view.unmount()
    flush()
  })

  it("gives the notice, not a card nobody would see, before consent", () => {
    // The chat is on screen, asking for consent: no keys card there yet.
    const view = render(() => (
      <>
        <ConversationalOnboardingController
          uid="u1"
          mode="onboarding"
          termsAccepted={() => false}
          setupFinished={() => false}
          steps={steps}
        />
        <SetupChat />
      </>
    ))
    flush()
    requestSettings("models")
    flush()
    expect(setupAside()).toBeNull()
    expect(toast).toHaveBeenCalledOnce()
    view.unmount()
    flush()
  })

  it("never lets an older controller publish over or clear a newer one's record", () => {
    let read!: () => Steps
    const dispose = createRoot((dispose) => {
      read = useSetupSteps()
      return dispose
    })
    // An account switch: the older controller's claim predates this one's,
    // and its late publish and cleanup land in the same flush.
    const older = claimSetupSteps()
    const view = mount()
    flush()
    expect(read()).toEqual({ terms: "completed" })
    publishSetupSteps(older, {
      uid: "u1",
      steps: { terms: "completed", apps: "completed" },
    })
    clearSetupSteps(older)
    flush()
    expect(read()).toEqual({ terms: "completed" })
    view.unmount()
    flush()
    expect(read()).toEqual({})
    dispose()
  })

  it("publishes the setup record the chat's steps read", () => {
    let read!: () => Steps
    const dispose = createRoot((dispose) => {
      read = useSetupSteps()
      return dispose
    })
    const view = mount()
    flush()
    expect(read()).toEqual({ terms: "completed" })
    setSteps({ terms: "completed", apps: "skipped" })
    flush()
    expect(read()).toEqual({ terms: "completed", apps: "skipped" })
    view.unmount()
    flush()
    expect(read()).toEqual({})
    dispose()
  })
})
