/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import AboutTabContent from "./AboutTabContent"
import { version as appVersion } from "../../../../package.json"

const mocks = vi.hoisted(() => ({
  isNative: false,
  nativeVersion: "1.0.12",
  getInfo: vi.fn(async () => ({
    name: "Ditto",
    id: "ai.omniaura.ditto",
    build: "13",
    version: mocks.nativeVersion,
  })),
  openWhatsNew: vi.fn(),
  track: vi.fn(),
}))

vi.mock("@capacitor/app", () => ({
  App: {
    getInfo: mocks.getInfo,
  },
}))

vi.mock("@/lib/platform", () => ({
  isNativePlatform: () => mocks.isNative,
}))

vi.mock("@/hooks/useWhatsNew", () => ({
  default: () => ({
    openWhatsNew: mocks.openWhatsNew,
  }),
}))

vi.mock("@/lib/analytics", () => ({
  track: mocks.track,
}))

vi.mock("@/components/WhatsNew/versionsList", () => ({
  ALL_VERSIONS_NEWEST_FIRST: Array.from({ length: 700 }, (_, index) => ({
    version: `${700 - index}.0.0`,
    Component: () => null,
  })),
}))

describe("AboutTabContent", () => {
  beforeEach(() => {
    mocks.isNative = false
    mocks.nativeVersion = "1.0.12"
    mocks.getInfo.mockClear()
    mocks.openWhatsNew.mockClear()
    mocks.track.mockClear()
  })

  afterEach(() => {
    cleanup()
  })

  it("shows the Ditto version without native app details on web", async () => {
    render(() => <AboutTabContent />)

    expect(screen.getByText("Ditto version")).toBeInTheDocument()
    expect(screen.getByText(`v${appVersion}`)).toBeInTheDocument()
    expect(screen.queryByText("App version")).toBeNull()
    expect(
      screen.queryByRole("button", { name: "What's new" })
    ).not.toBeInTheDocument()
    expect(mocks.getInfo).not.toHaveBeenCalled()
  })

  it("shows the Android versionName as App version on native Android", async () => {
    mocks.isNative = true
    mocks.nativeVersion = "1.0.12"

    render(() => <AboutTabContent />)

    expect(await screen.findByText("App version")).toBeInTheDocument()
    expect(screen.getByText("v1.0.12")).toBeInTheDocument()
    expect(mocks.getInfo).toHaveBeenCalledTimes(1)
  })

  it("shows the iOS marketing version as App version on native iOS", async () => {
    mocks.isNative = true
    mocks.nativeVersion = "1.0.4"

    render(() => <AboutTabContent />)

    expect(await screen.findByText("App version")).toBeInTheDocument()
    expect(screen.getByText("v1.0.4")).toBeInTheDocument()
    expect(mocks.getInfo).toHaveBeenCalledTimes(1)
  })

  it.each(["Older versions", "Newer versions", "Release notes for v679.0.0"])(
    "ignores repeated Enter on %s without blocking composition or a fresh press",
    async (name) => {
      render(() => <AboutTabContent />)
      await fireEvent.click(
        screen.getByRole("button", { name: "Older versions" })
      )
      const button = screen.getByRole("button", { name })
      const held = { key: "Enter", repeat: true }
      expect(fireEvent.keyDown(button, held)).toBe(false)
      expect(fireEvent.keyDown(button, { ...held, keyCode: 229 })).toBe(true)
      fireEvent.keyUp(button, { key: "Enter" })
      expect(fireEvent.keyDown(button, { key: "Enter" })).toBe(true)
    }
  )

  it("keeps the release list bounded while navigating older notes", async () => {
    render(() => <AboutTabContent />)
    const rows = () =>
      screen.getAllByRole("button", { name: /Release notes for/ })
    const newer = screen.getByRole("button", { name: "Newer versions" })
    expect(newer).toBeDisabled()
    expect(rows()).toHaveLength(20)
    expect(rows()[0]).toHaveAccessibleName("Release notes for v700.0.0")
    await fireEvent.click(
      screen.getByRole("button", { name: "Older versions" })
    )
    expect(rows()).toHaveLength(20)
    expect(rows()[0]).toHaveAccessibleName("Release notes for v680.0.0")
    await fireEvent.click(rows()[1]!)
    expect(rows()[1]).toHaveAttribute("aria-expanded", "true")
    await fireEvent.click(newer)
    expect(rows()[0]).toHaveAccessibleName("Release notes for v700.0.0")
  })
})
