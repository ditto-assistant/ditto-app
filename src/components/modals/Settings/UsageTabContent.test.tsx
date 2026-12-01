/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import UsageTabContent from "./UsageTabContent"

const mocks = vi.hoisted(() => ({
  openProviderKeys: vi.fn(),
}))

vi.mock("@/components/modals/Settings/APIKeysTabContent", () => ({
  default: () => <div>API keys content</div>,
}))

vi.mock("@/components/modals/Settings/PeerEarningsCard", () => ({
  default: () => <div>Agent earnings content</div>,
}))

vi.mock("@/components/modals/Settings/BillingTabContent", () => ({
  default: (props: { embedded?: boolean; showBalance?: boolean }) => (
    <div
      data-embedded={String(props.embedded)}
      data-show-balance={String(props.showBalance)}
    >
      Billing checkout content
    </div>
  ),
}))

vi.mock("@/lib/providerKeys", () => ({
  openProviderKeys: mocks.openProviderKeys,
}))

vi.mock("@/components/modals/Settings/ReceiptsSection", () => ({
  default: () => <div>Receipts content</div>,
}))

describe("UsageTabContent", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("renders the unified embedded billing surface without duplicate balance or receipts cards", () => {
    render(() => <UsageTabContent />)

    const billing = screen.getByText("Billing checkout content")
    expect(billing).toBeInTheDocument()
    expect(billing).toHaveAttribute("data-embedded", "true")
    expect(billing).toHaveAttribute("data-show-balance", "false")
    expect(screen.queryByText("Receipts content")).toBeNull()
    expect(screen.queryByText("Agent earnings content")).toBeNull()
  })

  // DITTO-2127: provider keys live on Models. Plans & usage keeps a one-line
  // pointer, not a second key editor.
  it("points to Models for provider keys instead of embedding them", () => {
    render(() => <UsageTabContent />)

    expect(screen.queryByText("API keys content")).toBeNull()
    expect(screen.queryByText("Your model provider keys")).toBeNull()
    expect(screen.getByText("Using your own keys?")).toBeInTheDocument()
    fireEvent.click(
      screen.getByRole("button", { name: "Manage them in Models" })
    )
    expect(mocks.openProviderKeys).toHaveBeenCalledOnce()
  })
})
