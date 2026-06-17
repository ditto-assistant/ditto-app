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

describe("UsageTabContent", () => {
  beforeEach(() => vi.clearAllMocks())

  it("shows usage controls and billing content", () => {
    render(() => <UsageTabContent />)

    expect(screen.getByText("API keys content")).toBeInTheDocument()
    expect(screen.getByText("Billing checkout content")).toBeInTheDocument()
  })
})
