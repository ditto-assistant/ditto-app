/// <reference lib="dom" />
import { render, screen } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import UsageTabContent from "./UsageTabContent"

vi.mock("@/components/modals/Settings/APIKeysTabContent", () => ({
  default: () => <div>API keys content</div>,
}))

vi.mock("@/components/modals/Settings/BillingTabContent", () => ({
  default: () => <div>Billing checkout content</div>,
}))

vi.mock("@/components/modals/Settings/OrgUsageSection", () => ({
  default: () => <div>Org usage content</div>,
}))

vi.mock("@/components/modals/Settings/ReceiptsSection", () => ({
  default: () => <div>Receipts content</div>,
}))

describe("UsageTabContent", () => {
  beforeEach(() => vi.clearAllMocks())

  it("shows usage controls and billing content", () => {
    render(() => <UsageTabContent />)

    expect(screen.getByText("API keys content")).toBeInTheDocument()
    expect(screen.getByText("Billing checkout content")).toBeInTheDocument()
    expect(screen.getByText("Org usage content")).toBeInTheDocument()
    expect(
      screen.getByText(/provider's rates, quotas, and charges apply/i)
    ).toBeInTheDocument()
    expect(
      screen.getByText(/available fallbacks.*standard 15% service markup/i)
    ).toBeInTheDocument()
  })
})
