/// <reference lib="dom" />
import { createStore, flush } from "solid-js"
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import UsageTabContent from "./UsageTabContent"

const mocks = vi.hoisted(() => ({
  openProviderKeys: vi.fn(),
  requestSettings: vi.fn(),
  userQuery: {
    data: { balance: 2_500_000_000 } as { balance?: number } | undefined,
    dataUpdatedAt: 1,
    fetchStatus: "idle" as "idle" | "fetching",
    isError: false,
    isPending: false,
    isSuccess: true,
  },
}))

vi.mock("@/components/modals/Settings/APIKeysTabContent", () => ({
  default: () => <div>API keys content</div>,
}))

vi.mock("@/components/modals/Settings/PeerEarningsCard", () => ({
  default: () => <div>Agent earnings content</div>,
}))

vi.mock("@/components/modals/Settings/BillingTabContent", () => ({
  default: (props: { showBalance?: boolean }) => (
    <div data-show-balance={String(props.showBalance)}>
      Billing checkout content
    </div>
  ),
}))

let balanceData = () => mocks.userQuery.data
vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({
    ...mocks.userQuery,
    get data() {
      return balanceData()
    },
  }),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "usage-test-user" }) }),
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "main",
}))

vi.mock("@/lib/providerKeys", () => ({
  openProviderKeys: mocks.openProviderKeys,
}))

vi.mock("@/components/modals/Settings/ReceiptsSection", () => ({
  default: () => <div>Receipts content</div>,
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  requestSettings: mocks.requestSettings,
}))

describe("UsageTabContent", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    balanceData = () => mocks.userQuery.data
    mocks.userQuery.data = { balance: 2_500_000_000 }
    mocks.userQuery.isPending = false
    mocks.userQuery.isError = false
    mocks.userQuery.fetchStatus = "idle"
  })

  it("shows usage controls and billing content", () => {
    render(() => <UsageTabContent />)

    expect(screen.getByText("Billing checkout content")).toBeInTheDocument()
    expect(screen.getByText("$2.50")).toBeInTheDocument()
    expect(screen.getByText("Balance")).toBeInTheDocument()
    expect(
      screen.getByText("Credits you can spend on usage, shown in dollars.")
    ).toBeInTheDocument()
    expect(screen.getByText("Billing checkout content")).toHaveAttribute(
      "data-show-balance",
      "false"
    )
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

  // Receipts moved to their own paged Settings page; a busy month made this
  // page hundreds of rows long.
  it("links to the Receipts page instead of listing receipts inline", () => {
    render(() => <UsageTabContent />)

    expect(screen.queryByText("Receipts content")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "View receipts" }))
    expect(mocks.requestSettings).toHaveBeenCalledWith("receipts")
  })

  it("updates the balance when settled query data reconciles in place", () => {
    const [data, setData] = createStore({ balance: 2_500_000_000 })
    balanceData = () => data
    render(() => <UsageTabContent />)
    expect(screen.getByText("$2.50")).toBeInTheDocument()

    setData((draft) => {
      draft.balance = 3_750_000_000
    })
    flush()
    expect(screen.getByText("$3.75")).toBeInTheDocument()
    expect(screen.queryByText("$2.50")).toBeNull()
  })

  it("does not present an unavailable balance as zero", () => {
    mocks.userQuery.data = undefined
    render(() => <UsageTabContent />)

    expect(screen.getByText("—")).toBeInTheDocument()
    expect(screen.queryByText("$0.00")).toBeNull()
  })

  it("shows a settled fallback when the user query is idle and pending", () => {
    mocks.userQuery.data = undefined
    mocks.userQuery.isPending = true
    render(() => <UsageTabContent />)

    expect(screen.getByText("—")).toBeInTheDocument()
    expect(screen.queryByText("$0.00")).toBeNull()
  })
})
