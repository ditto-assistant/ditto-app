/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { Route, Router } from "@solidjs/router"
import { beforeEach, describe, expect, it, vi } from "vitest"
import UsageTabContent from "./UsageTabContent"

const mocks = vi.hoisted(() => ({
  userQuery: {
    data: { balance: 2_500_000_000 } as { balance?: number } | undefined,
    dataUpdatedAt: 1,
    fetchStatus: "idle" as "idle" | "fetching",
    isError: false,
    isPending: false,
  },
}))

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
  useUser: () => mocks.userQuery,
}))

vi.mock("@/components/modals/Settings/OrgUsageSection", () => ({
  default: () => <div>Org usage content</div>,
}))

vi.mock("@/components/modals/Settings/ReceiptsSection", () => ({
  default: () => <div>Receipts content</div>,
}))

describe("UsageTabContent", () => {
  const renderUsage = () =>
    render(() => (
      <Router>
        <Route path="*" component={UsageTabContent} />
      </Router>
    ))

  beforeEach(() => {
    vi.clearAllMocks()
    mocks.userQuery.data = { balance: 2_500_000_000 }
    mocks.userQuery.isPending = false
    mocks.userQuery.isError = false
    mocks.userQuery.fetchStatus = "idle"
  })

  it("keeps each task in a separate keyboard accessible tab", async () => {
    renderUsage()

    expect(screen.getByRole("tab", { name: "Plan & credits" })).toHaveAttribute(
      "data-selected"
    )
    expect(screen.getByText("$2.50")).toBeInTheDocument()
    expect(screen.getByText("Billing checkout content")).toHaveAttribute(
      "data-show-balance",
      "false"
    )
    expect(
      screen.getByText("Org usage content").closest("[role=tabpanel]")
    ).not.toHaveAttribute("data-selected")
    fireEvent.click(screen.getByRole("tab", { name: "Organizations" }))
    await waitFor(() =>
      expect(
        screen.getByText("Org usage content").closest("[role=tabpanel]")
      ).toHaveAttribute("data-selected")
    )
    fireEvent.click(screen.getByRole("tab", { name: "Receipts" }))
    await waitFor(() =>
      expect(
        screen.getByText("Receipts content").closest("[role=tabpanel]")
      ).toHaveAttribute("data-selected")
    )
    fireEvent.click(screen.getByRole("tab", { name: "Provider keys" }))
    await waitFor(() =>
      expect(
        screen.getByText("API keys content").closest("[role=tabpanel]")
      ).toHaveAttribute("data-selected")
    )
    expect(
      screen.getByText(/available fallbacks.*standard 15% service markup/i)
    ).toBeInTheDocument()
  })

  it("does not present an unavailable balance as zero", () => {
    mocks.userQuery.data = undefined
    renderUsage()

    expect(screen.getByText("—")).toBeInTheDocument()
    expect(screen.queryByText("$0.00")).toBeNull()
  })

  it("shows a settled fallback when the user query is idle and pending", () => {
    mocks.userQuery.data = undefined
    mocks.userQuery.isPending = true
    renderUsage()

    expect(screen.getByText("—")).toBeInTheDocument()
    expect(screen.queryByText("$0.00")).toBeNull()
  })
})
