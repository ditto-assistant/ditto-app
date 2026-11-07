import { flush } from "solid-js"
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import SettingsButton from "./SettingsButton"

const mocks = vi.hoisted(() => ({
  onNavigate: vi.fn(),
  requestSettings: vi.fn(),
}))

vi.mock("@/components/shell/Brand", () => ({
  BrandIcon: () => <svg aria-hidden="true" />,
}))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openSettings: mocks.requestSettings,
  }),
}))

describe("SettingsButton", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("opens Settings without exposing the onboarding preview", () => {
    render(() => <SettingsButton onNavigate={mocks.onNavigate} />)

    fireEvent.click(screen.getByRole("button", { name: "Open Settings" }))
    flush()

    expect(mocks.requestSettings).toHaveBeenCalledWith("general")
    expect(mocks.onNavigate).toHaveBeenCalledOnce()
    expect(
      screen.queryByRole("button", { name: /onboarding/i })
    ).not.toBeInTheDocument()
  })
})
