import { fireEvent, render, screen } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import V2DevTestTools from "./V2DevTestTools"

const mocks = vi.hoisted(() => ({
  activatePreview: vi.fn(),
  deactivatePreview: vi.fn(),
  enabled: false,
  requestNewChat: vi.fn(),
  setActiveThreadId: vi.fn(),
}))

vi.mock("@/components/v2/v2OnboardingDevState", () => ({
  activateV2OnboardingDevMode: mocks.activatePreview,
  deactivateV2OnboardingDevMode: mocks.deactivatePreview,
  v2OnboardingDevEnabled: () => mocks.enabled,
}))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openNewChat: () => {
      mocks.setActiveThreadId(null)
      mocks.requestNewChat()
    },
  }),
}))

describe("V2DevTestTools", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.enabled = false
  })

  it("starts the local onboarding preview from Dev settings", () => {
    render(() => <V2DevTestTools />)

    fireEvent.click(screen.getByRole("button", { name: "Start preview" }))

    expect(mocks.setActiveThreadId).toHaveBeenCalledWith(null)
    expect(mocks.requestNewChat).toHaveBeenCalledOnce()
    expect(mocks.activatePreview).toHaveBeenCalledOnce()
  })

  it("exposes a stop control only while the preview is active", () => {
    mocks.enabled = true
    render(() => <V2DevTestTools />)

    fireEvent.click(screen.getByRole("button", { name: "Stop preview" }))

    expect(mocks.deactivatePreview).toHaveBeenCalledOnce()
  })
})
