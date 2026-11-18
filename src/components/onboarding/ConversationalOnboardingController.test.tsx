import { render } from "@solidjs/testing-library"
import { createRoot, createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { OnboardingStepResolution } from "@/api/onboardingProfile"
import { requestSettings } from "@/hooks/useHomeScreen"
import { setupAside } from "@/lib/setupAside"
import ConversationalOnboardingController from "./ConversationalOnboardingController"
import { useSetupSteps } from "./conversationalOnboardingState"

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
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openNewChat: vi.fn(),
    openMainAgent: vi.fn(),
  }),
}))

type Steps = Readonly<Record<string, OnboardingStepResolution>>

describe("ConversationalOnboardingController in the setup chat (DITTO-2778)", () => {
  const [steps, setSteps] = createSignal<Steps>({ terms: "completed" })
  const mount = () =>
    render(() => (
      <ConversationalOnboardingController
        uid="u1"
        mode="onboarding"
        termsAccepted={() => true}
        setupFinished={() => false}
        steps={steps}
      />
    ))
  beforeEach(() => {
    toast.mockClear()
    setSteps({ terms: "completed" })
    flush()
  })
  afterEach(() => flush())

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
