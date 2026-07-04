/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"
import type { JSX } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import MobileLayout from "@/components/MobileLayout"

const mocks = vi.hoisted(() => ({
  drawerOpen: false,
  mainSurface: "chat",
  setMobileDrawerOpen: vi.fn((open: boolean) => {
    mocks.drawerOpen = open
  }),
}))

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )

  return {
    Menu: Icon,
  }
})

vi.mock("@/components/ActionButton", () => ({
  default: () => null,
}))

vi.mock("@/components/MobileDock", () => ({
  default: () => null,
}))

vi.mock("@/components/threads/ThreadDrawer", () => ({
  ThreadDrawer: () => null,
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  mainSurface: () => mocks.mainSurface,
}))

vi.mock("@/hooks/useSettingsSidebar", () => ({
  useSettingsSidebar: () => ({
    mobileDrawerOpen: () => mocks.drawerOpen,
    setMobileDrawerOpen: mocks.setMobileDrawerOpen,
  }),
}))

describe("MobileLayout", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.drawerOpen = false
    mocks.mainSurface = "chat"
  })

  it("opens the sidebar from the settings surface", () => {
    mocks.mainSurface = "settings"
    render(() => (
      <MobileLayout topBar={<div />} chatFeed={<div>Settings surface</div>} />
    ))

    fireEvent.click(screen.getByRole("button", { name: "Open sidebar" }))

    expect(mocks.setMobileDrawerOpen).toHaveBeenCalledWith(true)
  })
})
