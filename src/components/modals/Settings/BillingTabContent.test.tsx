/// <reference lib="dom" />
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { createSignal } from "solid-js"
import BillingTabContent from "./BillingTabContent"

const mocks = vi.hoisted(() => ({
  monthlyAmount: 10,
  additionalTiers: [] as Array<{
    description: string
    mostPopular: boolean
    name: string
    planTier: number
    prices: Array<{
      amount: number
      currency: string
      interval: string
      lookupKey: string
    }>
  }>,
  createCheckout: vi.fn(),
  createPortal: vi.fn(),
  revision: (() => 0) as () => number,
  userPending: false,
  isNative: false,
  isNativeIOS: false,
  userData: {
    balance: 0,
    billingProvider: "none",
    cancelAtPeriodEnd: false,
    planTier: 0,
    stripeCustomerID: undefined as string | undefined,
    subscriptionStatus: "free",
  } as {
    balance: number
    billingProvider: "none" | "stripe" | "revenuecat"
    cancelAtPeriodEnd: boolean
    email?: string
    planTier: number
    stripeCustomerID?: string
    subscriptionStatus: string
    testBalance?: number
    testPlanTier?: number
    testSubscriptionStatus?: string
  },
}))

vi.mock("@/api/subscriptions", () => ({
  createBillingPortalSession: mocks.createPortal,
  createSubscriptionCheckoutSession: mocks.createCheckout,
  getSubscriptionTiers: vi.fn(),
}))

vi.mock("@/lib/platform", () => ({
  isNativePlatform: () => mocks.isNative,
  isNativeIOSPlatform: () => mocks.isNativeIOS,
}))

vi.mock("./NativeBillingLink", () => ({
  default: () => <div>Browser handoff billing</div>,
}))

vi.mock("./NativeRevenueCatBillingCard", () => ({
  default: () => <div>RevenueCat billing</div>,
}))

vi.mock("./ReferralInviteNote", () => ({
  default: () => <div>Referral invite note</div>,
}))

vi.mock("./CreditTopUpCard", () => ({
  default: (props: { showBalance?: boolean }) => (
    <div data-show-balance={String(props.showBalance)}>Credit top-up</div>
  ),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ email: "test@example.com", uid: "user-1" }),
  }),
}))

vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({
    get data() {
      mocks.revision()
      if (mocks.userPending) throw new Error("Pending billing data read")
      return mocks.userData
    },
    get isLoading() {
      mocks.revision()
      return false
    },
    get isPending() {
      mocks.revision()
      return mocks.userPending
    },
    status: "success",
  }),
}))

vi.mock("@tanstack/solid-query", () => ({
  useQuery: () => ({
    data: {
      tiers: [
        {
          description: "Monthly Ditto access",
          mostPopular: true,
          name: "Spark",
          planTier: 1,
          prices: [
            {
              amount: mocks.monthlyAmount,
              currency: "usd",
              interval: "month",
              lookupKey: "pro_monthly",
            },
          ],
        },
        ...mocks.additionalTiers,
      ],
    },
    isLoading: false,
    isPending: false,
    status: "success",
  }),
}))

describe("BillingTabContent", () => {
  beforeEach(() => {
    vi.unstubAllEnvs()
    mocks.isNative = false
    mocks.isNativeIOS = false
    mocks.monthlyAmount = 10
    mocks.revision = () => 0
    mocks.userPending = false
    mocks.additionalTiers = []
    mocks.userData = {
      balance: 0,
      billingProvider: "none",
      cancelAtPeriodEnd: false,
      planTier: 0,
      stripeCustomerID: undefined,
      subscriptionStatus: "free",
    }
    vi.clearAllMocks()
  })

  it("renders web Stripe billing outside native builds", () => {
    render(() => <BillingTabContent />)

    expect(screen.getByText("Ditto billing")).toBeInTheDocument()
    expect(screen.getByText("Credit top-up")).toBeInTheDocument()
    expect(screen.getByText("Referral invite note")).toBeInTheDocument()
    expect(screen.queryByText("RevenueCat billing")).toBeNull()
    expect(screen.queryByText("Browser handoff billing")).toBeNull()
  })

  it("hides both embedded balance copies while preserving billing controls", () => {
    render(() => <BillingTabContent embedded showBalance={false} />)

    expect(screen.queryByText("Balance")).toBeNull()
    expect(screen.getByText("Credit top-up")).toHaveAttribute(
      "data-show-balance",
      "false"
    )
    expect(screen.getByText("Status")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: /Set up Ditto billing/ })
    ).toBeInTheDocument()
  })

  it("preserves major currency units for $100 monthly plans", () => {
    mocks.monthlyAmount = 100
    render(() => <BillingTabContent />)
    expect(screen.getByText("$100/mo")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Set up Ditto billing for $100/mo" })
    ).toBeInTheDocument()
    expect(screen.queryByText("$1/mo")).toBeNull()
  })

  it("uses one flat V2 group with pressed plan rows", () => {
    render(() => <BillingTabContent />)

    const billing = screen.getByRole("region", { name: "Ditto billing" })
    const statusRow = within(billing).getByText("Status").closest("div")
    const selectedPlan = within(billing).getByRole("button", { name: /Flex/ })

    expect(billing).toHaveClass("v2-settings-group")
    expect(billing.querySelector('[data-slot="card"]')).toBeNull()
    expect(statusRow?.closest(".v2-settings-row")).not.toBeNull()
    expect(selectedPlan).toHaveAttribute("aria-pressed", "true")
    expect(selectedPlan).toHaveAttribute(
      "aria-labelledby",
      "billing-plan-1-label billing-plan-1-price"
    )
    expect(selectedPlan).toHaveAttribute(
      "aria-describedby",
      "billing-plan-1-description billing-plan-1-state"
    )
    expect(selectedPlan).toHaveAccessibleName(/Flex.*\$/)
    expect(selectedPlan.closest("li")).toHaveClass("v2-settings-row")
    expect(selectedPlan.closest("li")).toHaveAttribute("data-tone", "positive")
  })

  it("keeps plan selection and checkout identifiers unchanged", async () => {
    mocks.additionalTiers = [
      {
        description: "More monthly Ditto access",
        mostPopular: false,
        name: "Plus",
        planTier: 2,
        prices: [
          {
            // Major currency units — see the $100 case above.
            amount: 20,
            currency: "usd",
            interval: "month",
            lookupKey: "plus_monthly",
          },
        ],
      },
    ]
    mocks.createCheckout.mockRejectedValueOnce(new Error("Navigation blocked"))

    render(() => <BillingTabContent />)

    const flex = screen.getByRole("button", { name: /Flex/ })
    const plus = screen.getByRole("button", { name: /Plus/ })
    expect(flex).toHaveAttribute("aria-pressed", "true")
    expect(plus).toHaveAttribute("aria-pressed", "false")

    fireEvent.click(plus)

    expect(flex).toHaveAttribute("aria-pressed", "false")
    expect(plus).toHaveAttribute("aria-pressed", "true")
    fireEvent.click(
      screen.getByRole("button", {
        name: /Set up Ditto billing for \$20\/mo/,
      })
    )

    await waitFor(() => {
      expect(mocks.createCheckout).toHaveBeenCalledWith({
        email: "test@example.com",
        lookupKey: "plus_monthly",
        planTier: 2,
      })
    })
  })

  it("renders RevenueCat billing for native iOS", () => {
    mocks.isNative = true
    mocks.isNativeIOS = true

    render(() => <BillingTabContent />)

    expect(screen.getByText("RevenueCat billing")).toBeInTheDocument()
    expect(screen.getByText("Referral invite note")).toBeInTheDocument()
    expect(screen.queryByText("Credit top-up")).toBeNull()
    expect(screen.queryByText("Browser handoff billing")).toBeNull()
  })

  it("keeps browser handoff billing for other native platforms", () => {
    mocks.isNative = true
    mocks.isNativeIOS = false

    render(() => <BillingTabContent />)

    expect(screen.getByText("Browser handoff billing")).toBeInTheDocument()
    expect(screen.getByText("Credit top-up")).toBeInTheDocument()
    expect(screen.queryByText("RevenueCat billing")).toBeNull()
  })

  it("shows Stripe portal management only when a Stripe customer is present", () => {
    mocks.userData = {
      balance: 0,
      billingProvider: "stripe",
      cancelAtPeriodEnd: false,
      planTier: 1,
      stripeCustomerID: "cus_test",
      subscriptionStatus: "active",
    }

    render(() => <BillingTabContent />)

    expect(screen.getByText("Manage subscription")).toBeInTheDocument()
    expect(screen.queryByText("Managed through Apple")).toBeNull()
  })

  it("keeps the subscribed plan separate from comparisons and opens the generic portal", async () => {
    mocks.userData = {
      ...mocks.userData,
      billingProvider: "stripe",
      planTier: 1,
      stripeCustomerID: "cus_current",
      subscriptionStatus: "active",
    }
    mocks.additionalTiers = [
      {
        description: "More monthly Ditto access",
        mostPopular: false,
        name: "Plus",
        planTier: 2,
        prices: [
          {
            amount: 20,
            currency: "usd",
            interval: "month",
            lookupKey: "plus_monthly",
          },
        ],
      },
    ]
    mocks.createPortal.mockRejectedValueOnce(new Error("Navigation blocked"))
    render(() => <BillingTabContent />)

    const current = screen.getByRole("button", { name: /Flex/ })
    const comparison = screen.getByRole("button", { name: /Plus/ })
    fireEvent.click(comparison)

    expect(current).toHaveAttribute("aria-pressed", "false")
    expect(current).toHaveAccessibleDescription(/Current plan/)
    expect(comparison).toHaveAttribute("aria-pressed", "true")
    expect(comparison).toHaveAccessibleDescription(/Previewing/)
    expect(
      within(current.closest("li")!).getByText("Current plan")
    ).toBeInTheDocument()
    expect(
      within(comparison.closest("li")!).queryByText("Current plan")
    ).toBeNull()
    const manage = screen.getByRole("button", { name: "Manage subscription" })
    expect(manage).toHaveAccessibleDescription(
      "Plan selections here are for comparison. Choose and confirm changes in the billing portal."
    )
    expect(mocks.createPortal).not.toHaveBeenCalled()
    fireEvent.click(manage)
    await waitFor(() =>
      expect(mocks.createPortal).toHaveBeenCalledWith({
        stripeCustomerID: "cus_current",
      })
    )
    expect(mocks.createCheckout).not.toHaveBeenCalled()
  })

  it("retains the current plan and portal surface during an idle-pending profile refresh", () => {
    const [revision, setRevision] = createSignal(0)
    mocks.revision = revision
    mocks.userData = {
      ...mocks.userData,
      billingProvider: "stripe",
      planTier: 1,
      stripeCustomerID: "cus_current",
      subscriptionStatus: "active",
    }
    render(() => <BillingTabContent />)
    const manage = screen.getByRole("button", { name: "Manage subscription" })

    mocks.userPending = true
    setRevision(1)
    expect(screen.getByText("Current plan")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Manage subscription" })).toBe(
      manage
    )
    expect(manage).toBeDisabled()
    expect(
      screen.queryByRole("button", { name: /Set up Ditto billing/ })
    ).toBeNull()

    mocks.userPending = false
    setRevision(2)
    expect(manage).not.toBeDisabled()
  })

  it("does not open Stripe management for RevenueCat subscriptions on web", () => {
    mocks.userData = {
      balance: 5_000_000_000,
      billingProvider: "revenuecat",
      cancelAtPeriodEnd: false,
      planTier: 1,
      stripeCustomerID: undefined,
      subscriptionStatus: "active",
    }

    render(() => <BillingTabContent />)

    expect(screen.getByText("Balance")).toBeInTheDocument()
    expect(screen.getByText("$5.00")).toBeInTheDocument()
    expect(screen.getByText("Managed through Apple")).toBeInTheDocument()
    expect(
      screen.getByText(
        "You chose to manage billing through Apple. Open Ditto on iOS or Apple Subscriptions to make changes to this plan."
      )
    ).toBeInTheDocument()
    expect(screen.queryByText("Flex")).toBeNull()
    expect(screen.queryByText("Manage subscription")).toBeNull()
    expect(screen.queryByText(/Set up Ditto billing/)).toBeNull()
  })

  it("shows separate TestFlight billing fields in test environments on web", () => {
    mocks.userData = {
      balance: 0,
      billingProvider: "none",
      cancelAtPeriodEnd: false,
      email: "customer@example.com",
      planTier: 0,
      stripeCustomerID: undefined,
      subscriptionStatus: "free",
      testBalance: 10_000_000_000,
      testPlanTier: 2,
      testSubscriptionStatus: "active",
    }

    render(() => <BillingTabContent />)

    expect(screen.getByText("Free")).toBeInTheDocument()
    expect(screen.getByText("Balance")).toBeInTheDocument()
    expect(screen.getByText("$0.00")).toBeInTheDocument()
    expect(screen.getByText("Status - TestFlight")).toBeInTheDocument()
    expect(screen.getByText("Plus - TestFlight")).toBeInTheDocument()
    expect(screen.getByText("Test Balance")).toBeInTheDocument()
    expect(screen.getByText("$10.00")).toBeInTheDocument()
    expect(screen.getByText("Managed through Apple")).toBeInTheDocument()
    expect(screen.queryByText("Flex")).toBeNull()
    expect(screen.queryByText("Manage subscription")).toBeNull()
    expect(screen.queryByText(/Set up Ditto billing/)).toBeNull()
  })

  it("shows TestFlight billing fields for any account in test environments", () => {
    mocks.userData = {
      balance: 0,
      billingProvider: "none",
      cancelAtPeriodEnd: false,
      email: "another-customer@example.com",
      planTier: 0,
      stripeCustomerID: undefined,
      subscriptionStatus: "free",
      testBalance: 20_000_000_000,
      testPlanTier: 3,
      testSubscriptionStatus: "active",
    }

    render(() => <BillingTabContent />)

    expect(screen.getByText("Status - TestFlight")).toBeInTheDocument()
    expect(screen.getByText("Pro - TestFlight")).toBeInTheDocument()
    expect(screen.getByText("Test Balance")).toBeInTheDocument()
    expect(screen.getByText("$20.00")).toBeInTheDocument()
  })

  it("shows generic TestFlight status when backend tier is missing on web", () => {
    mocks.userData = {
      balance: 0,
      billingProvider: "none",
      cancelAtPeriodEnd: false,
      email: "reviewer@omniaura.ai",
      planTier: 0,
      stripeCustomerID: undefined,
      subscriptionStatus: "free",
      testBalance: 10_000_000_000,
      testPlanTier: 0,
      testSubscriptionStatus: "active",
    }

    render(() => <BillingTabContent />)

    expect(screen.getByText("Status - TestFlight")).toBeInTheDocument()
    expect(screen.getByText("TestFlight")).toBeInTheDocument()
    expect(screen.queryByText("Plus - TestFlight")).toBeNull()
  })

  it("shows top-up-only test balance without TestFlight subscription state on web", () => {
    mocks.userData = {
      balance: 0,
      billingProvider: "none",
      cancelAtPeriodEnd: false,
      email: "reviewer@omniaura.ai",
      planTier: 0,
      stripeCustomerID: undefined,
      subscriptionStatus: "free",
      testBalance: 10_000_000_000,
      testPlanTier: 0,
      testSubscriptionStatus: "none",
    }

    render(() => <BillingTabContent />)

    expect(screen.queryByText("Status - TestFlight")).toBeNull()
    expect(screen.getByText("Test Balance")).toBeInTheDocument()
    expect(screen.getByText("$10.00")).toBeInTheDocument()
    expect(screen.queryByText("Managed through Apple")).toBeNull()
    expect(screen.getByText("Flex")).toBeInTheDocument()
  })

  it("hides TestFlight subscription fields in production on web", () => {
    vi.stubEnv("DEV", false)
    vi.stubEnv("MODE", "production")
    mocks.userData = {
      balance: 0,
      billingProvider: "none",
      cancelAtPeriodEnd: false,
      email: "customer@example.com",
      planTier: 0,
      stripeCustomerID: undefined,
      subscriptionStatus: "free",
      testBalance: 5_000_000_000,
      testPlanTier: 1,
      testSubscriptionStatus: "active",
    }

    render(() => <BillingTabContent />)

    expect(screen.getByText("Free")).toBeInTheDocument()
    expect(screen.getByText("Balance")).toBeInTheDocument()
    expect(screen.getByText("$0.00")).toBeInTheDocument()
    expect(screen.getByText("Flex")).toBeInTheDocument()
    expect(screen.getByText(/Set up Ditto billing/)).toBeInTheDocument()
    expect(screen.queryByText("Managed through Apple")).toBeNull()
    expect(screen.queryByText("Status - TestFlight")).toBeNull()
    expect(screen.queryByText("Test Balance")).toBeNull()
  })
})
