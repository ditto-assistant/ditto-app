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
  ALL_VERSIONS_NEWEST_FIRST: Array.from({ length: 12 }, (_, index) => ({
    version: `${12 - index}.0.0`,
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

  it("renders recent release notes first and expands the full history on demand", async () => {
    render(() => <AboutTabContent />)

    expect(
      screen.getByRole("button", { name: "Release notes for v12.0.0" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Release notes for v4.0.0" })
    ).toBeNull()

    await fireEvent.click(
      screen.getByRole("button", { name: "Show all 12 versions" })
    )

    expect(
      screen.getByRole("button", { name: "Release notes for v4.0.0" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Show recent versions" })
    ).toHaveAttribute("aria-expanded", "true")
  })
})
