/// <reference lib="dom" />
import { render, screen } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import UsageTabContent from "./UsageTabContent"

vi.mock("@/components/modals/Settings/APIKeysTabContent", () => ({
  default: () => <div>API keys content</div>,
}))

vi.mock("@/components/modals/Settings/BillingTabContent", () => ({
  default: (props: { showBalance?: boolean }) => (
    <div data-show-balance={String(props.showBalance)}>
      Billing checkout content
    </div>
  ),
}))

vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({
    data: { balance: 2_500_000_000 },
    dataUpdatedAt: 1,
    isError: false,
    isPending: false,
  }),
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
    expect(screen.getByText("$2.50")).toBeInTheDocument()
    expect(screen.getByText("Balance")).toBeInTheDocument()
    expect(screen.getByText("Billing checkout content")).toHaveAttribute(
      "data-show-balance",
      "false"
    )
    expect(screen.getByText("Org usage content")).toBeInTheDocument()
    const disclosure = screen.getByText("Your provider keys").closest("details")
    expect(disclosure).not.toHaveAttribute("open")
    expect(disclosure).toContainElement(screen.getByText("API keys content"))
    expect(
      screen
        .getByText("Billing checkout content")
        .compareDocumentPosition(disclosure!) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(
      screen.getByText(/available fallbacks.*standard 15% service markup/i)
    ).toBeInTheDocument()
  })
})
