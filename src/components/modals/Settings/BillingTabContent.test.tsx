import { flush, onSettled } from "solid-js"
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

vi.mock("@/hooks/useFeatures", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useFeatures")>()),
  useCachedFeature: () => () => mocks.weeklyLimitsEnabled,
}))
vi.mock("./UsageForecast", () => ({ default: () => null }))
vi.mock("./OrgSpendLimitsLinks", () => ({ default: () => null }))
vi.mock("@solidjs/router", () => ({ useLocation: () => ({ search: "" }) }))

const mocks = vi.hoisted(() => ({
  weeklyLimitsEnabled: false,
  billingSnapshot: { status: "legacy" } as Record<string, unknown> | undefined,
  billingSnapshotError: false,
  monthlyAmount: 10,
  resourceSubscription: undefined as Record<string, unknown> | undefined,
  resourceCatalogEnabled: undefined as boolean | undefined,
  userPending: false,
  readPending: undefined as (() => boolean) | undefined,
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
  requestSettings: vi.fn(),
  autoTopUpSummary: undefined as
    | { enabled: boolean; monthlyBudgetCents: number }
    | undefined,
  autoTopUpSummaryError: false,
  assign: vi.fn(),
  notifyError: vi.fn(),
  readUserID: undefined as (() => string) | undefined,
  isPWA: true,
  isDesktop: false,
  revision: (() => 0) as () => number,
  isNative: false,
  isNativeAndroid: false,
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

vi.mock("@/lib/errors", () => ({ notifyError: mocks.notifyError }))

vi.mock("@/lib/platform", () => ({
  isDesktopApp: () => mocks.isDesktop,
  getPlatformInfo: () => ({ isPWA: mocks.isPWA }),
  isNativePlatform: () => mocks.isNative,
  isNativeAndroidPlatform: () => mocks.isNativeAndroid,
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

vi.mock("./LockToSubscribeCard", () => ({ default: () => null }))

vi.mock("./CreditTopUpCard", () => ({
  default: (props: { showBalance?: boolean }) => (
    <div data-show-balance={String(props.showBalance)}>Credit top-up</div>
  ),
}))

vi.mock("./AutoTopUpCard", () => ({
  default: (props: { openRequest?: number }) => (
    <div data-open-request={String(props.openRequest ?? 0)}>
      Automatic credit top-ups
    </div>
  ),
}))
// Pay with TAO has its own tests (PayWithTaoCard.test.tsx).
vi.mock("./PayWithTaoCard", () => ({ default: () => null }))
vi.mock("./AutoTopUpOffer", () => ({
  default: (props: { onSetUp: () => void }) => (
    <button type="button" onClick={() => props.onSetUp()}>
      Offer set up
    </button>
  ),
}))
vi.mock("./ResourceUsageCard", () => ({
  default: () => <div>Resource usage</div>,
}))
vi.mock("./ResourcePlanCard", () => ({
  default: (props: { onCatalogReady?: (enabled: boolean) => void }) => {
    if (mocks.resourceCatalogEnabled !== undefined) {
      onSettled(() => {
        props.onCatalogReady?.(mocks.resourceCatalogEnabled!)
      })
    }
    return <div>Resource plans</div>
  },
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({
      email: "test@example.com",
      uid: mocks.readUserID?.() ?? "user-1",
    }),
  }),
}))

vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({
    get isSuccess() {
      mocks.revision()
      return !(mocks.readPending?.() ?? mocks.userPending)
    },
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
      return mocks.readPending?.() ?? mocks.userPending
    },
    status: "success",
  }),
}))

vi.mock("@/hooks/useResourceBilling", () => ({
  useResourceBilling: () => ({
    snapshot: () => mocks.billingSnapshot,
    query: {
      get isError() {
        return mocks.billingSnapshotError
      },
    },
  }),
}))

vi.mock("@/api/resourceSubscriptions", () => ({
  getResourceSubscription: vi.fn(),
}))

vi.mock("@/api/autoTopUp", () => ({
  getAutoTopUp: vi.fn(),
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  requestSettings: mocks.requestSettings,
}))

vi.mock("@tanstack/solid-query", () => ({
  useQuery: (options: () => { queryKey: unknown[] }) => {
    const key = options().queryKey[0]
    if (key === "resourceSubscription")
      return {
        data: mocks.resourceSubscription,
        isSuccess: true,
        isLoading: false,
        isPending: false,
        isRefetchError: false,
        status: "success",
      }
    if (key === "autoTopUp")
      return {
        data: mocks.autoTopUpSummary,
        isError: mocks.autoTopUpSummaryError,
        isSuccess: !mocks.autoTopUpSummaryError,
        isLoading: false,
        isPending: false,
        isRefetchError:
          mocks.autoTopUpSummaryError && mocks.autoTopUpSummary !== undefined,
        status: mocks.autoTopUpSummaryError ? "error" : "success",
      }
    return {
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
      isSuccess: true,
      isRefetchError: false,
      status: "success",
    }
  },
}))

describe("BillingTabContent", () => {
  beforeEach(() => {
    mocks.weeklyLimitsEnabled = false
    vi.unstubAllEnvs()
    sessionStorage.clear()
    mocks.isPWA = true
    mocks.isDesktop = false
    delete window.dittoDesktop
    mocks.isNative = false
    mocks.isNativeAndroid = false
    mocks.isNativeIOS = false
    mocks.monthlyAmount = 10
    mocks.resourceCatalogEnabled = false
    mocks.resourceSubscription = undefined
    mocks.autoTopUpSummary = undefined
    mocks.autoTopUpSummaryError = false
    mocks.billingSnapshot = { status: "legacy" }
    mocks.billingSnapshotError = false
    mocks.readPending = undefined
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
    mocks.readUserID = undefined
    mocks.createPortal.mockReset().mockResolvedValue({
      url: "https://billing.stripe.com/test-portal",
    })
    mocks.assign.mockReset()
    Object.defineProperty(window, "location", {
      value: { origin: "https://app.example.com", assign: mocks.assign },
      writable: true,
    })
  })

  it("does not offer legacy checkout while the resource catalog is unresolved", () => {
    mocks.resourceCatalogEnabled = undefined
    render(() => <BillingTabContent />)
    flush()
    expect(
      screen.queryByRole("button", { name: /Set up Ditto billing/ })
    ).toBeNull()
    expect(mocks.createCheckout).not.toHaveBeenCalled()
  })
  it("does not flash legacy billing while a catalog-enabled user's profile resolves", () => {
    mocks.resourceCatalogEnabled = true
    const [pending, setPending] = createSignal(true)
    mocks.readPending = pending
    render(() => <BillingTabContent />)
    flush()
    expect(screen.queryByText("Ditto billing")).toBeNull()
    setPending(false)
    flush()
    expect(screen.queryByText("Ditto billing")).toBeNull()
    expect(screen.getByText("Resource plans")).toBeTruthy()
    expect(mocks.createCheckout).not.toHaveBeenCalled()
  })
  it("keeps legacy status and balance loading when the resource catalog is disabled", () => {
    mocks.resourceCatalogEnabled = false
    mocks.userPending = true
    render(() => <BillingTabContent />)
    flush()
    expect(screen.getByText("Status")).toBeTruthy()
    expect(screen.getByText("Balance")).toBeTruthy()
  })

  it("renders web Stripe billing outside native builds and preserves both funding panels across mode switches", () => {
    render(() => <BillingTabContent />)
    flush()

    expect(screen.getByText("Ditto billing")).toBeInTheDocument()
    const topUp = screen.getByText("Credit top-up")
    const autoTopUp = screen.getByText("Automatic credit top-ups")
    expect(topUp).toBeVisible()
    expect(autoTopUp).not.toBeVisible()
    expect(screen.getByText("Referral invite note")).toBeInTheDocument()
    expect(screen.queryByText("RevenueCat billing")).toBeNull()
    expect(screen.queryByText("Browser handoff billing")).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "Auto-refill" }))
    flush()
    expect(screen.getByText("Automatic credit top-ups")).toBe(autoTopUp)
    expect(autoTopUp).toBeVisible()
    expect(topUp).not.toBeVisible()

    fireEvent.click(screen.getByRole("button", { name: "One-time pack" }))
    flush()
    // Same DOM nodes remain mounted so unsaved form drafts are not discarded.
    expect(screen.getByText("Credit top-up")).toBe(topUp)
    expect(topUp).toBeVisible()
    expect(autoTopUp).not.toBeVisible()
  })

  it("puts the post-subscribe offer first and routes it to the auto-top-up form", () => {
    render(() => <BillingTabContent />)
    flush()
    const offer = screen.getByRole("button", { name: "Offer set up" })
    const plans = screen.getByText("Resource plans")
    expect(
      offer.compareDocumentPosition(plans) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    fireEvent.click(offer)
    flush()
    // The offer switches to Auto-refill and opens the form; it never calls a billing API itself.
    const card = screen.getByText("Automatic credit top-ups")
    expect(card).toHaveAttribute("data-open-request", "1")
    expect(mocks.createCheckout).not.toHaveBeenCalled()
    expect(mocks.createPortal).not.toHaveBeenCalled()
  })

  it("reopens the Auto-refill tab when returning from Stripe card setup", () => {
    sessionStorage.setItem(
      "ditto.autoTopUpSetupHandoff:user-1:personal",
      String(Date.now())
    )
    render(() => <BillingTabContent />)
    flush()
    expect(screen.getByText("Automatic credit top-ups")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Auto-refill" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
  })

  it("shows summary strip credits, auto-refill status, and routes View receipts or Stripe portal", () => {
    mocks.userData.balance = 2_500_000_000
    mocks.autoTopUpSummary = { enabled: true, monthlyBudgetCents: 10_000 }
    render(() => <BillingTabContent />)
    flush()
    const summary = screen.getByRole("region", { name: "Billing summary" })
    expect(within(summary).getByText("Pay as you go")).toBeInTheDocument()
    expect(
      within(summary).getByTestId("billing-credit-balance")
    ).toHaveTextContent("2.5B credits")
    expect(within(summary).getByText("On · $100/mo cap")).toBeInTheDocument()
    fireEvent.click(
      within(summary).getByRole("button", { name: "View receipts" })
    )
    expect(mocks.requestSettings).toHaveBeenCalledWith("receipts")
  })

  it("formats cent-level auto-refill caps, keeps cached status on refetch error, and shows Unavailable on initial failure", () => {
    mocks.autoTopUpSummary = { enabled: true, monthlyBudgetCents: 10_999 }
    const first = render(() => <BillingTabContent />)
    flush()
    expect(
      within(screen.getByRole("region", { name: "Billing summary" })).getByText(
        "On · $109.99/mo cap"
      )
    ).toBeInTheDocument()
    first.unmount()

    // Refetch error with cached data retains the last settled status.
    mocks.autoTopUpSummary = { enabled: true, monthlyBudgetCents: 10_999 }
    mocks.autoTopUpSummaryError = true
    const cached = render(() => <BillingTabContent />)
    flush()
    expect(
      within(screen.getByRole("region", { name: "Billing summary" })).getByText(
        "On · $109.99/mo cap"
      )
    ).toBeInTheDocument()
    cached.unmount()

    // Initial load error with no data shows Unavailable, never Off.
    mocks.autoTopUpSummary = undefined
    mocks.autoTopUpSummaryError = true
    render(() => <BillingTabContent />)
    flush()
    const summary = screen.getByRole("region", { name: "Billing summary" })
    expect(within(summary).getByText("Unavailable")).toBeInTheDocument()
    expect(within(summary).queryByText("Off")).toBeNull()
  })

  it("shows Unavailable instead of Payment needed when a versioned billing snapshot is unavailable", () => {
    mocks.billingSnapshot = {
      billingModel: "flexible_credits",
      planKey: "pro",
      planName: "Pro",
      status: "unavailable",
    }
    render(() => <BillingTabContent />)
    flush()
    const summary = screen.getByRole("region", { name: "Billing summary" })
    expect(within(summary).getByText("Unavailable")).toBeInTheDocument()
    expect(within(summary).queryByText(/Payment needed/)).toBeNull()
    expect(within(summary).queryByText("Pay as you go")).toBeNull()
  })

  it("does not present an unavailable credit balance as zero in the summary strip", () => {
    mocks.billingSnapshot = {
      billingModel: "flexible_credits",
      planKey: "pro",
      planName: "Pro",
      status: "active",
      flexibleAllowance: {
        granted: 60_000_000_000,
        used: 10_000_000_000,
        reserved: 0,
        remaining: 50_000_000_000,
      },
    }
    mocks.userData = {
      ...mocks.userData,
      balance: undefined as unknown as number,
    }
    render(() => <BillingTabContent />)
    flush()
    const summary = screen.getByRole("region", { name: "Billing summary" })
    const balance = within(summary).getByTestId("billing-credit-balance")
    expect(balance).toHaveTextContent("—")
    expect(balance).not.toHaveTextContent("0 credits")
    expect(within(summary).queryByText(/top-up/)).toBeNull()
  })

  it.each([false, true])(
    "describes a weekly plan as usage, not a credit amount (lifted=%s)",
    (unlimitedActive) => {
      mocks.weeklyLimitsEnabled = true
      mocks.billingSnapshot = {
        billingModel: "flexible_credits",
        planKey: "pro",
        planName: "Pro",
        status: "active",
        flexibleAllowance: {
          granted: 11_500_000_000,
          used: 150_000_000,
          reserved: 0,
          remaining: 11_350_000_000,
        },
        weeklyLimit: {
          remaining: 11_350_000_000,
          totalLimit: 11_500_000_000,
          unlimitedActive,
        },
      }
      render(() => <BillingTabContent />)
      flush()
      const summary = screen.getByRole("region", { name: "Billing summary" })
      expect(summary).toHaveTextContent(
        unlimitedActive
          ? "Weekly limit temporarily lifted"
          : "99% of weekly usage left + "
      )
      expect(summary).not.toHaveTextContent("11.35B")
      expect(
        screen.queryByText(/Monthly included credits/)
      ).not.toBeInTheDocument()
    }
  )

  it("keeps the monthly wording when weekly limits are off", () => {
    mocks.billingSnapshot = {
      billingModel: "flexible_credits",
      planKey: "pro",
      planName: "Pro",
      status: "active",
      flexibleAllowance: {
        granted: 60_000_000_000,
        used: 0,
        reserved: 0,
        remaining: 60_000_000_000,
      },
      weeklyLimit: { remaining: 1, totalLimit: 2, unlimitedActive: false },
    }
    render(() => <BillingTabContent />)
    flush()
    expect(
      screen.getByRole("region", { name: "Billing summary" })
    ).toHaveTextContent("60B plan + ")
    expect(screen.getByText(/Monthly included credits/)).toBeInTheDocument()
    expect(screen.queryByText(/[Ww]eekly/)).not.toBeInTheDocument()
  })

  it("puts plan selection before credit funding and collapsed usage controls, hiding empty usage", () => {
    const view = render(() => <BillingTabContent />)
    flush()
    const plans = screen.getByText("Resource plans")
    const topup = screen.getByText("Credit top-up")
    expect(
      plans.compareDocumentPosition(topup) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    const usageDisclosure = screen.getByRole("button", {
      name: /Usage & resource limits/,
    })
    expect(usageDisclosure).toHaveAttribute("aria-expanded", "false")
    expect(screen.queryByText("Resource usage")).toBeNull()
    fireEvent.click(usageDisclosure)
    flush()
    expect(screen.getByText("Resource usage")).toBeInTheDocument()
    view.unmount()

    mocks.billingSnapshot = { status: "unavailable" }
    render(() => <BillingTabContent />)
    flush()
    expect(
      screen.queryByRole("button", { name: /Usage & resource limits/ })
    ).toBeNull()
  })
  it("preserves legacy plan selection and checkout when the resource rollout is disabled", () => {
    mocks.resourceCatalogEnabled = false
    render(() => <BillingTabContent />)
    flush()
    expect(screen.getByRole("button", { name: /Flex/ })).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Set up Ditto billing for $10/mo" })
    ).toBeEnabled()
  })

  // DITTO-823 F3: with sales paused, a v5 (campaign Pro) account was offered
  // the legacy Flex/Plus/Legend/Pro plans and an enabled legacy checkout
  // under the new-plan paused notice.
  it("offers no legacy plans or checkout to a v5 account while sales are paused", () => {
    mocks.resourceCatalogEnabled = false
    mocks.billingSnapshot = {
      billingModel: "flexible_credits",
      planVersion: "2026-10-v5",
      planKey: "pro",
      planName: "Pro",
      status: "active",
    }
    render(() => <BillingTabContent />)
    flush()
    expect(
      screen.queryByRole("button", { name: /Set up Ditto billing/ })
    ).toBeNull()
    expect(screen.queryByRole("button", { name: /Flex/ })).toBeNull()
    expect(screen.queryByText("Ditto billing")).toBeNull()
    expect(mocks.createCheckout).not.toHaveBeenCalled()
  })
  it("offers no legacy checkout before the payer's contract is known", () => {
    mocks.resourceCatalogEnabled = false
    mocks.billingSnapshot = undefined
    render(() => <BillingTabContent />)
    flush()
    expect(
      screen.queryByRole("button", { name: /Set up Ditto billing/ })
    ).toBeNull()
  })
  it("treats a legacy-status snapshot as legacy whatever its plan version", () => {
    mocks.resourceCatalogEnabled = false
    mocks.billingSnapshot = { status: "legacy", planVersion: "2025-legacy-v4" }
    render(() => <BillingTabContent />)
    flush()
    expect(
      screen.getByRole("button", { name: "Set up Ditto billing for $10/mo" })
    ).toBeEnabled()
  })
  it("keeps status and balance, without checkout, when the billing snapshot fails", () => {
    mocks.resourceCatalogEnabled = false
    mocks.billingSnapshot = undefined
    mocks.billingSnapshotError = true
    render(() => <BillingTabContent />)
    flush()
    expect(screen.getByText("Status")).toBeTruthy()
    expect(screen.getByText("Balance")).toBeTruthy()
    expect(
      screen.queryByRole("button", { name: /Set up Ditto billing/ })
    ).toBeNull()
  })
  it("keeps legacy subscription management for a v5 account while sales are paused", () => {
    mocks.resourceCatalogEnabled = false
    mocks.billingSnapshot = {
      billingModel: "flexible_credits",
      planVersion: "2026-10-v5",
      planKey: "pro",
      planName: "Pro",
      status: "active",
    }
    mocks.userData = {
      ...mocks.userData,
      planTier: 1,
      stripeCustomerID: "cus_legacy",
      subscriptionStatus: "active",
    }
    render(() => <BillingTabContent />)
    flush()
    expect(
      screen.getByRole("button", { name: /Manage subscription/ })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /Set up Ditto billing/ })
    ).toBeNull()
  })
  it("hides the retired checkout and duplicate balance for modern Free accounts", () => {
    mocks.resourceCatalogEnabled = true
    render(() => <BillingTabContent />)
    flush()
    expect(
      screen.queryByRole("button", { name: /Set up Ditto billing/ })
    ).toBeNull()
    expect(screen.queryByText("Ditto billing")).toBeNull()
    expect(screen.queryByText("Balance")).toBeNull()
    expect(screen.getByText("Credit top-up")).toBeInTheDocument()
  })

  it("keeps the authoritative plan and wallet surfaces while a modern account retains a legacy Free profile", () => {
    mocks.resourceCatalogEnabled = true
    mocks.userData.subscriptionStatus = "free"
    mocks.userData.billingProvider = "none"
    mocks.userData.stripeCustomerID = undefined
    render(() => <BillingTabContent />)
    flush()
    expect(screen.getByText("Resource plans")).toBeInTheDocument()
    expect(screen.getByText("Credit top-up")).toBeInTheDocument()
    fireEvent.click(
      screen.getByRole("button", { name: /Usage & resource limits/ })
    )
    flush()
    expect(screen.getByText("Resource usage")).toBeInTheDocument()
    expect(screen.queryByText("Status")).toBeNull()
    expect(screen.queryByText("Free")).toBeNull()
    expect(mocks.createCheckout).not.toHaveBeenCalled()
  })
  it("preserves subscription management when the resource catalog owns plan purchases", () => {
    mocks.resourceCatalogEnabled = true
    mocks.userData = {
      balance: 0,
      billingProvider: "stripe",
      cancelAtPeriodEnd: false,
      planTier: 1,
      stripeCustomerID: "cus_existing",
      subscriptionStatus: "active",
    }
    render(() => <BillingTabContent />)
    flush()
    expect(
      screen.getByRole("button", { name: "Manage subscription" })
    ).toBeEnabled()
    expect(
      screen.queryByRole("button", { name: /Set up Ditto billing/ })
    ).toBeNull()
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
    flush()
    expect(screen.getByText("$100/mo")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Set up Ditto billing for $100/mo" })
    ).toBeInTheDocument()
    expect(screen.queryByText("$1/mo")).toBeNull()
  })

  it("uses one flat V2 group with pressed plan rows", () => {
    render(() => <BillingTabContent />)
    flush()

    const billing = screen.getByRole("region", { name: "Ditto billing" })
    const statusRow = within(billing).getByText("Status").closest("div")
    const selectedPlan = within(billing).getByRole("button", { name: /Flex/ })

    expect(billing).toHaveClass("settings-group")
    expect(billing.querySelector('[data-slot="card"]')).toBeNull()
    expect(statusRow?.closest(".settings-row")).not.toBeNull()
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
    expect(selectedPlan.closest("li")).toHaveClass("settings-row")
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
    flush()

    const flex = screen.getByRole("button", { name: /Flex/ })
    const plus = screen.getByRole("button", { name: /Plus/ })
    expect(flex).toHaveAttribute("aria-pressed", "true")
    expect(plus).toHaveAttribute("aria-pressed", "false")

    fireEvent.click(plus)
    flush()

    expect(flex).toHaveAttribute("aria-pressed", "false")
    expect(plus).toHaveAttribute("aria-pressed", "true")
    fireEvent.click(
      screen.getByRole("button", {
        name: /Set up Ditto billing for \$20\/mo/,
      })
    )
    flush()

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
    flush()

    expect(screen.getByText("RevenueCat billing")).toBeInTheDocument()
    expect(screen.getByText("Referral invite note")).toBeInTheDocument()
    expect(screen.queryByText("Credit top-up")).toBeNull()
    expect(screen.queryByText("Browser handoff billing")).toBeNull()
    expect(screen.queryByText("Automatic credit top-ups")).toBeNull()
    expect(screen.queryByText("Resource plans")).toBeNull()
    expect(
      screen.queryByRole("button", { name: /Set up Ditto billing/ })
    ).toBeNull()
  })

  it("keeps browser handoff billing for other native platforms", () => {
    mocks.isNative = true
    mocks.isNativeIOS = false
    render(() => <BillingTabContent />)
    flush()

    expect(screen.getByText("Browser handoff billing")).toBeInTheDocument()
    expect(screen.getByText("Credit top-up")).toBeInTheDocument()
    expect(screen.queryByText("RevenueCat billing")).toBeNull()
    expect(screen.queryByText("Automatic credit top-ups")).toBeNull()
    expect(screen.queryByText("Resource plans")).toBeNull()
    expect(
      screen.queryByRole("button", { name: /Set up Ditto billing/ })
    ).toBeNull()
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
    flush()

    expect(screen.getByText("Manage subscription")).toBeInTheDocument()
    expect(screen.queryByText("Managed through Apple")).toBeNull()
  })
  it.each(["PWA", "desktop"])(
    "clears the %s spinner after external handoff and reopens the same portal",
    async (surface) => {
      mocks.isPWA = surface === "PWA"
      mocks.isDesktop = surface === "desktop"
      if (mocks.isDesktop) {
        Object.defineProperty(window, "dittoDesktop", {
          configurable: true,
          value: {
            platform: "electron",
            openExternal: async (url: string) => {
              mocks.assign(url)
              return { ok: true }
            },
          },
        })
      }
      mocks.userData.stripeCustomerID = "cus_test"
      let complete!: (session: { url: string }) => void
      mocks.createPortal.mockReturnValueOnce(
        new Promise((resolve) => {
          complete = resolve
        })
      )
      render(() => <BillingTabContent />)
      flush()
      fireEvent.click(
        screen.getByRole("button", { name: "Manage subscription" })
      )
      flush()
      expect(
        screen.getByRole("button", { name: "Opening portal" })
      ).toBeDisabled()
      expect(screen.queryByText("Stripe opened in your browser")).toBeNull()
      expect(mocks.assign).not.toHaveBeenCalled()

      complete({ url: "https://billing.stripe.com/test-portal" })
      await waitFor(() => {
        expect(
          screen.getByText("Continue on Stripe in your browser")
        ).toBeInTheDocument()
        expect(screen.getByRole("button", { name: "Open again" })).toBeEnabled()
      })
      expect(screen.queryByText("Stripe opened in your browser")).toBeNull()
      const visibility = vi
        .spyOn(document, "visibilityState", "get")
        .mockReturnValue("hidden")
      fireEvent(document, new Event("visibilitychange"))
      visibility.mockRestore()
      expect(screen.queryByText("Stripe opened in your browser")).toBeNull()
      expect(
        screen.getByText("Continue on Stripe in your browser")
      ).toBeInTheDocument()
      expect(screen.queryByText("Opening portal")).toBeNull()
      expect(mocks.assign).toHaveBeenCalledExactlyOnceWith(
        "https://billing.stripe.com/test-portal"
      )
      fireEvent.click(screen.getByRole("button", { name: "Open again" }))
      flush()
      expect(mocks.assign).toHaveBeenCalledTimes(2)
      expect(mocks.assign).toHaveBeenLastCalledWith(
        "https://billing.stripe.com/test-portal"
      )
      expect(mocks.createPortal).toHaveBeenCalledOnce()
      expect(
        screen.getByText("Continue on Stripe in your browser")
      ).toBeInTheDocument()
    }
  )

  it("does not flash an opened message in a normal browser tab before Stripe navigation commits", async () => {
    mocks.isPWA = false
    mocks.userData.stripeCustomerID = "cus_test"
    render(() => <BillingTabContent />)
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Manage subscription" }))
    flush()
    await waitFor(() => expect(mocks.assign).toHaveBeenCalledOnce())
    expect(
      screen.getByRole("button", { name: "Opening portal" })
    ).toBeDisabled()
    expect(screen.queryByRole("button", { name: "Open again" })).toBeNull()
    expect(screen.queryByText("Stripe opened in your browser")).toBeNull()
    expect(screen.queryByText("Continue on Stripe in your browser")).toBeNull()
  })

  it.each([60_000, 10 * 60_000])(
    "requests a fresh portal after the immediate reopen window (%s ms)",
    async (elapsed) => {
      let now = 1_000_000
      const clock = vi.spyOn(Date, "now").mockImplementation(() => now)
      try {
        mocks.userData.stripeCustomerID = "cus_test"
        render(() => <BillingTabContent />)
        flush()
        fireEvent.click(
          screen.getByRole("button", { name: "Manage subscription" })
        )
        flush()
        await waitFor(() =>
          expect(
            screen.getByRole("button", { name: "Open again" })
          ).toBeEnabled()
        )
        now += elapsed
        mocks.createPortal.mockResolvedValueOnce({
          url: "https://billing.stripe.com/fresh-portal",
        })
        fireEvent.click(screen.getByRole("button", { name: "Open again" }))
        flush()
        await waitFor(() =>
          expect(mocks.assign).toHaveBeenLastCalledWith(
            "https://billing.stripe.com/fresh-portal"
          )
        )
        expect(mocks.createPortal).toHaveBeenCalledTimes(2)
        expect(screen.getByRole("button", { name: "Open again" })).toBeEnabled()
        fireEvent.click(screen.getByRole("button", { name: "Open again" }))
        flush()
        expect(mocks.assign).toHaveBeenLastCalledWith(
          "https://billing.stripe.com/fresh-portal"
        )
        expect(mocks.createPortal).toHaveBeenCalledTimes(2)
      } finally {
        clock.mockRestore()
      }
    }
  )

  it.each(["API", "navigation"])(
    "recovers from a portal %s failure without claiming Stripe opened",
    async (failure) => {
      mocks.userData.stripeCustomerID = "cus_test"
      const error = new Error("private provider details")
      if (failure === "API") mocks.createPortal.mockRejectedValueOnce(error)
      else
        mocks.assign.mockImplementationOnce(() => {
          throw error
        })
      render(() => <BillingTabContent />)
      flush()
      fireEvent.click(
        screen.getByRole("button", { name: "Manage subscription" })
      )
      flush()
      await waitFor(() =>
        expect(mocks.notifyError).toHaveBeenCalledWith(
          error,
          expect.any(Function),
          expect.objectContaining({
            operation: "Unable to open subscription portal",
          })
        )
      )
      expect(
        screen.getByRole("button", { name: "Manage subscription" })
      ).toBeEnabled()
      expect(screen.queryByText("Stripe opened in your browser")).toBeNull()
      expect(screen.queryByRole("button", { name: "Open again" })).toBeNull()
      expect(screen.queryByText("private provider details")).toBeNull()
      fireEvent.click(
        screen.getByRole("button", { name: "Manage subscription" })
      )
      flush()
      await waitFor(() =>
        expect(
          screen.getByText("Continue on Stripe in your browser")
        ).toBeInTheDocument()
      )
    }
  )

  it.each([
    { isPWA: true, failure: false },
    { isPWA: false, failure: false },
    { isPWA: true, failure: true },
    { isPWA: false, failure: true },
  ])(
    "clears a stale account portal request (PWA=$isPWA, failure=$failure)",
    async ({ isPWA, failure }) => {
      mocks.isPWA = isPWA
      const [userID, setUserID] = createSignal("user-1")
      mocks.readUserID = userID
      mocks.userData.stripeCustomerID = "cus_test"
      let complete!: (session: { url: string }) => void
      let reject!: (error: Error) => void
      mocks.createPortal.mockReturnValueOnce(
        new Promise((resolve, fail) => {
          complete = resolve
          reject = fail
        })
      )
      render(() => <BillingTabContent />)
      flush()
      fireEvent.click(
        screen.getByRole("button", { name: "Manage subscription" })
      )
      flush()
      setUserID("user-2")
      flush()
      if (failure) reject(new Error("Previous account request failed"))
      else complete({ url: "https://billing.stripe.com/test-portal" })
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Manage subscription" })
        ).toBeEnabled()
      )
      expect(mocks.assign).not.toHaveBeenCalled()
      expect(mocks.notifyError).not.toHaveBeenCalled()
      expect(screen.queryByRole("button", { name: "Open again" })).toBeNull()
    }
  )

  it("hides a completed handoff when the account changes", async () => {
    const [userID, setUserID] = createSignal("user-1")
    mocks.readUserID = userID
    mocks.userData.stripeCustomerID = "cus_test"
    render(() => <BillingTabContent />)
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Manage subscription" }))
    flush()
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Open again" })).toBeEnabled()
    )
    setUserID("user-2")
    flush()
    expect(screen.queryByRole("button", { name: "Open again" })).toBeNull()
    expect(screen.queryByText("Stripe opened in your browser")).toBeNull()
  })

  it("reports a failed reopen without creating another session or leaving a spinner", async () => {
    mocks.userData.stripeCustomerID = "cus_test"
    render(() => <BillingTabContent />)
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Manage subscription" }))
    flush()
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Open again" })).toBeEnabled()
    )
    mocks.assign.mockImplementationOnce(() => {
      throw new Error("navigation failed")
    })
    fireEvent.click(screen.getByRole("button", { name: "Open again" }))
    flush()
    await waitFor(() => expect(mocks.notifyError).toHaveBeenCalledOnce())
    expect(mocks.createPortal).toHaveBeenCalledOnce()
    expect(screen.getByRole("button", { name: "Open again" })).toBeEnabled()
    expect(screen.queryByText("Opening portal")).toBeNull()
  })

  it.each(["canceled", "free"])(
    "keeps Stripe portal accessible for %s customers after catalog rollout",
    async (status) => {
      mocks.resourceCatalogEnabled = true
      mocks.userData = {
        balance: 0,
        billingProvider: "stripe",
        cancelAtPeriodEnd: false,
        planTier: 0,
        stripeCustomerID: "cus_retained",
        subscriptionStatus: status,
      }
      render(() => <BillingTabContent />)
      flush()
      const portal = screen.getByRole("button", {
        name: /manage subscription/i,
      })
      expect(portal).toBeEnabled()
      fireEvent.click(portal)
      flush()
      await waitFor(() => expect(mocks.createPortal).toHaveBeenCalledOnce())
    }
  )

  // pr-3260 QA (F7): a minted legacy tier with no recorded provider and no
  // profile Stripe customer bought Pro through Stripe. Billing said "Managed
  // through Apple" and offered no Stripe management.
  it("manages a Stripe Pro plan bought on top of a provider-less legacy tier", async () => {
    mocks.resourceCatalogEnabled = true
    mocks.userData = {
      balance: 1_000_000_000,
      billingProvider: "none",
      cancelAtPeriodEnd: false,
      planTier: 2,
      stripeCustomerID: undefined,
      subscriptionStatus: "active",
    }
    mocks.resourceSubscription = {
      available: true,
      legacy: false,
      planKey: "pro",
      status: "active",
      paidSeats: 5,
      price: { amountCents: 12200, currency: "usd", interval: "month" },
    }
    render(() => <BillingTabContent />)
    flush()
    expect(screen.queryByText("Managed through Apple")).toBeNull()
    const portal = screen.getByRole("button", { name: /manage subscription/i })
    fireEvent.click(portal)
    flush()
    await waitFor(() => expect(mocks.createPortal).toHaveBeenCalledOnce())
  })
  it.each([true, false])(
    "never guesses Apple or offers checkout for a provider-less paid tier (catalog %s)",
    (catalog) => {
      mocks.resourceCatalogEnabled = catalog
      mocks.userData = {
        balance: 0,
        billingProvider: "none",
        cancelAtPeriodEnd: false,
        planTier: 2,
        stripeCustomerID: undefined,
        subscriptionStatus: "active",
      }
      render(() => <BillingTabContent />)
      flush()
      expect(screen.queryByText("Managed through Apple")).toBeNull()
      expect(
        screen.queryByRole("button", { name: /manage subscription/i })
      ).toBeNull()
      expect(
        screen.queryByRole("button", { name: /Set up Ditto billing/ })
      ).toBeNull()
    }
  )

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
    flush()

    const current = screen.getByRole("button", { name: /Flex/ })
    const comparison = screen.getByRole("button", { name: /Plus/ })
    fireEvent.click(comparison)
    flush()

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
    flush()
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
    flush()
    const manage = screen.getByRole("button", { name: "Manage subscription" })

    mocks.userPending = true
    setRevision(1)
    flush()
    expect(
      within(screen.getByRole("region", { name: "Ditto billing" })).getByText(
        "Current plan"
      )
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Manage subscription" })).toBe(
      manage
    )
    expect(manage).toBeDisabled()
    expect(
      screen.queryByRole("button", { name: /Set up Ditto billing/ })
    ).toBeNull()

    mocks.userPending = false
    setRevision(2)
    flush()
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
    flush()

    expect(screen.getByText("Balance")).toBeInTheDocument()
    expect(screen.getAllByText("5B credits").length).toBeGreaterThanOrEqual(1)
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
    flush()

    expect(screen.getAllByText("Pay as you go").length).toBeGreaterThanOrEqual(
      1
    )
    expect(screen.getByText("Balance")).toBeInTheDocument()
    expect(screen.getAllByText("0 credits").length).toBeGreaterThanOrEqual(1)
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
    flush()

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
    flush()

    expect(screen.getByText("Status - TestFlight")).toBeInTheDocument()
    expect(screen.getByText("TestFlight")).toBeInTheDocument()
    expect(screen.queryByText("Plus - TestFlight")).toBeNull()
  })

  it("shows top-up-only test balance with a ready resource catalog on web", () => {
    mocks.resourceCatalogEnabled = true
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
    flush()

    expect(screen.queryByText("Status - TestFlight")).toBeNull()
    expect(screen.getByText("Test Balance")).toBeInTheDocument()
    expect(screen.getByText("$10.00")).toBeInTheDocument()
    expect(screen.queryByText("Managed through Apple")).toBeNull()
    expect(screen.getByText("Resource plans")).toBeInTheDocument()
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
    flush()

    expect(screen.getAllByText("Pay as you go").length).toBeGreaterThanOrEqual(
      1
    )
    expect(screen.getByText("Balance")).toBeInTheDocument()
    expect(screen.getAllByText("0 credits").length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText("Flex")).toBeInTheDocument()
    expect(screen.getByText(/Set up Ditto billing/)).toBeInTheDocument()
    expect(screen.queryByText("Managed through Apple")).toBeNull()
    expect(screen.queryByText("Status - TestFlight")).toBeNull()
    expect(screen.queryByText("Test Balance")).toBeNull()
  })
})

// DITTO-823: a paid Plus or Pro plan never writes the legacy profile status,
// which stays "free"; the Ditto billing Status must name the real plan.
describe("BillingTabContent versioned plan status", () => {
  beforeEach(() => {
    mocks.resourceCatalogEnabled = true
    mocks.userData = {
      balance: 1_000_000_000,
      billingProvider: "none",
      cancelAtPeriodEnd: false,
      planTier: 0,
      stripeCustomerID: undefined,
      subscriptionStatus: "free",
    }
    mocks.resourceSubscription = {
      available: true,
      legacy: false,
      planKey: "solo",
      status: "active",
    }
  })

  it("shows the paid plan, not the legacy Free status", () => {
    mocks.billingSnapshot = {
      billingModel: "flexible_credits",
      planKey: "solo",
      planName: "Plus",
      status: "active",
    }
    render(() => <BillingTabContent />)
    flush()
    const billing = screen.getByRole("region", { name: "Ditto billing" })
    expect(within(billing).getByText("Plus · Active")).toBeInTheDocument()
    expect(within(billing).queryByText("Free")).toBeNull()
  })

  it("asks for payment when the paid plan is past due", () => {
    mocks.resourceSubscription = {
      ...mocks.resourceSubscription,
      status: "past_due",
    }
    mocks.billingSnapshot = {
      billingModel: "flexible_credits",
      planKey: "pro",
      planName: "Pro",
      status: "past_due",
    }
    render(() => <BillingTabContent />)
    flush()
    const billing = screen.getByRole("region", { name: "Ditto billing" })
    expect(
      within(billing).getByText("Pro · Payment needed")
    ).toBeInTheDocument()
  })

  it("shows Managed through Google Play on web when resourceSubscription reports nativeStore google_play", () => {
    mocks.userData = {
      balance: 0,
      billingProvider: "revenuecat",
      cancelAtPeriodEnd: false,
      planTier: 0,
      stripeCustomerID: undefined,
      subscriptionStatus: "active",
    }
    mocks.resourceSubscription = {
      available: true,
      legacy: false,
      nativeStore: "google_play",
      planKey: "solo",
      status: "native",
    }
    mocks.billingSnapshot = {
      billingModel: "flexible_credits",
      planKey: "solo",
      planName: "Plus",
      status: "active",
    }
    render(() => <BillingTabContent />)
    flush()
    expect(screen.getByText("Managed through Google Play")).toBeInTheDocument()
    expect(
      screen.getByText(/Open Ditto on Android or Google Play Subscriptions/i)
    ).toBeInTheDocument()
    expect(screen.queryByText("Managed through Apple")).toBeNull()
  })

  it("shows generic mobile app store guidance on web when status is native but nativeStore is omitted", () => {
    mocks.userData = {
      balance: 0,
      billingProvider: "revenuecat",
      cancelAtPeriodEnd: false,
      planTier: 0,
      stripeCustomerID: undefined,
      subscriptionStatus: "active",
    }
    mocks.resourceSubscription = {
      available: true,
      legacy: false,
      planKey: "solo",
      status: "native",
    }
    mocks.billingSnapshot = {
      billingModel: "flexible_credits",
      planKey: "solo",
      planName: "Plus",
      status: "active",
    }
    render(() => <BillingTabContent />)
    flush()
    expect(
      screen.getByText("Managed through mobile app store")
    ).toBeInTheDocument()
    expect(screen.queryByText("Managed through Apple")).toBeNull()
    expect(screen.queryByText("Managed through Google Play")).toBeNull()
  })

  it("shows generic mobile app store guidance on web when RevenueCat v5 subscriber has unresolved resourceSubscription", () => {
    mocks.userData = {
      balance: 0,
      billingProvider: "revenuecat",
      cancelAtPeriodEnd: false,
      planTier: 0,
      stripeCustomerID: undefined,
      subscriptionStatus: "active",
    }
    mocks.resourceSubscription = undefined
    mocks.billingSnapshot = {
      billingModel: "flexible_credits",
      planKey: "solo",
      planName: "Plus",
      status: "active",
    }
    render(() => <BillingTabContent />)
    flush()
    expect(
      screen.getByText("Managed through mobile app store")
    ).toBeInTheDocument()
    expect(screen.queryByText("Managed through Apple")).toBeNull()
  })

  it("does not infer Apple from a positive profile planTier when nonlegacy resourceSubscription omits nativeStore", () => {
    mocks.userData = {
      balance: 0,
      billingProvider: "revenuecat",
      cancelAtPeriodEnd: false,
      planTier: 1,
      stripeCustomerID: undefined,
      subscriptionStatus: "active",
    }
    mocks.resourceSubscription = {
      legacy: false,
      planKey: "solo",
      planVersion: "2026_10_actual_usage_v5",
      status: "native",
    }
    mocks.billingSnapshot = {
      billingModel: "flexible_credits",
      planKey: "solo",
      planName: "Plus",
      status: "active",
    }
    render(() => <BillingTabContent />)
    flush()
    expect(
      screen.getByText("Managed through mobile app store")
    ).toBeInTheDocument()
    expect(screen.queryByText("Managed through Apple")).toBeNull()
    expect(screen.queryByText("Managed through Google Play")).toBeNull()
  })

  it("keeps Android billing inert on Browser handoff until VITE_REVENUECAT_GOOGLE_API_KEY is set", () => {
    mocks.isNative = true
    mocks.isNativeAndroid = true
    mocks.isNativeIOS = false
    vi.stubEnv("VITE_REVENUECAT_GOOGLE_API_KEY", "")

    const { unmount } = render(() => <BillingTabContent />)
    flush()
    expect(screen.getByText("Browser handoff billing")).toBeInTheDocument()
    expect(screen.queryByText("RevenueCat billing")).toBeNull()
    unmount()

    vi.stubEnv("VITE_REVENUECAT_GOOGLE_API_KEY", "goog_test_key")
    render(() => <BillingTabContent />)
    flush()
    expect(screen.getByText("RevenueCat billing")).toBeInTheDocument()
    expect(screen.queryByText("Browser handoff billing")).toBeNull()
  })
})
