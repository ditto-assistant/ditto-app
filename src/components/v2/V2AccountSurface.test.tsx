import { fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import V2AccountSurface from "./V2AccountSurface"
import { V2ShellNavigationContext } from "./V2ShellNavigationContext"

const mocks = vi.hoisted(() => ({
  requestSettings: vi.fn(),
  setSettingsSurfaceTab: vi.fn(),
  settingsTab: "storage",
  openSidebar: vi.fn(),
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  settingsSurfaceTab: () => mocks.settingsTab,
}))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openSettings: (tab?: string) => {
      if (tab) mocks.setSettingsSurfaceTab(tab)
      mocks.requestSettings()
    },
  }),
}))

describe("V2AccountSurface", () => {
  afterEach(() => {
    mocks.settingsTab = "storage"
    vi.clearAllMocks()
  })

  it("gives nested Settings screens a visible route back to Account", async () => {
    render(() => (
      <V2ShellNavigationContext.Provider
        value={{ openSidebar: mocks.openSidebar }}
      >
        <V2AccountSurface settingsSurface={<div>Storage settings</div>} />
      </V2ShellNavigationContext.Provider>
    ))

    expect(
      screen.getByRole("heading", { name: "Private Storage" })
    ).toBeInTheDocument()
    await fireEvent.click(
      screen.getByRole("button", { name: "Open settings navigation" })
    )
    expect(mocks.openSidebar).toHaveBeenCalledOnce()

    await fireEvent.click(
      screen.getByRole("button", { name: "Back to Account" })
    )

    expect(mocks.setSettingsSurfaceTab).toHaveBeenCalledWith("general")
    expect(mocks.requestSettings).toHaveBeenCalledOnce()
  })
})
