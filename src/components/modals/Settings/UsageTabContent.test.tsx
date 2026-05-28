/// <reference lib="dom" />
import { render, screen } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import UsageTabContent from "./UsageTabContent"

const mocks = vi.hoisted(() => ({
  isNative: false,
}))

vi.mock("@/lib/platform", () => ({
  isNativePlatform: () => mocks.isNative,
}))

vi.mock("@/components/modals/Settings/APIKeysTabContent", () => ({
  default: () => <div>API keys content</div>,
}))

vi.mock("@/components/modals/Settings/BillingTabContent", () => ({
  default: () => <div>Billing checkout content</div>,
}))

describe("UsageTabContent", () => {
  beforeEach(() => {
    mocks.isNative = false
  })

  it("keeps web checkout available outside Capacitor builds", () => {
    render(() => <UsageTabContent />)

    expect(screen.getByText("API keys content")).toBeInTheDocument()
    expect(screen.getByText("Billing checkout content")).toBeInTheDocument()
    expect(screen.queryByText("Open heyditto.ai")).toBeNull()
  })

  it("replaces billing checkout with a browser handoff in native builds", () => {
    mocks.isNative = true

    render(() => <UsageTabContent />)

    expect(screen.getByText("API keys content")).toBeInTheDocument()
    expect(screen.queryByText("Billing checkout content")).toBeNull()
    expect(screen.getByText("Open heyditto.ai")).toBeInTheDocument()
  })
})
