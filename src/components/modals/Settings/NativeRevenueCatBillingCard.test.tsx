import { flush } from "solid-js"
/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import NativeRevenueCatBillingCard from "./NativeRevenueCatBillingCard"

type MockPurchasePlan = {
  billingPeriod: "monthly" | "yearly" | "other"
  catalog?: "v5" | "legacy"
  currencyCode?: string
  description: string
  id: string
  introOfferText?: string
  packageIdentifier: string
  packageType: string
  periodText: string
  planKey?: "solo" | "pro"
  price: number
  pricePerMonthText?: string
  priceText: string
  productId: string
  tierNumber: number
  title: string
}

const mocks = vi.hoisted(() => ({
  authUser: { email: "test@example.com", uid: "user-1" } as {
    email: string
    uid: string
  } | null,
  hasRevenueCatCancelledRenewal: vi.fn(() => false),
  preflightRevenueCatSubscriptionPurchase: vi.fn(() => Promise.resolve()),
  purchaseRevenueCatCreditProduct: vi.fn(),
  purchaseRevenueCatPlan: vi.fn(),
  refreshRevenueCatCreditPurchase: vi.fn(),
  refreshRevenueCatSubscription: vi.fn(() => Promise.resolve({})),
  restoreRevenueCatPurchases: vi.fn(),
  showNativeSubscriptionManagement: vi.fn(() => Promise.resolve()),
  storefrontCountryCode: null as string | null,
  storefrontLoading: false,
  storefrontUnavailable: true,
  syncRevenueCatCustomerInfo: vi.fn(() =>
    Promise.resolve({
      activeSubscriptions: [] as string[],
      managementURL: null as string | null,
      subscriptionsByProductIdentifier: {},
    })
  ),
  plansQuery: {
    data: [
      {
        billingPeriod: "monthly",
        description: "Monthly Ditto access",
        id: "default:$rc_monthly:ditto_plus_monthly",
        introOfferText: "7 days free",
        packageIdentifier: "$rc_monthly",
        packageType: "MONTHLY",
        periodText: "Monthly",
        price: 9.99,
        priceText: "$9.99",
        currencyCode: "USD",
        productId: "ditto_plus_monthly",
        tierNumber: 1,
        title: "Ditto Plus",
      },
      {
        billingPeriod: "yearly",
        description: "Yearly Ditto access",
        id: "default:$rc_annual:ditto_plus_annual",
        packageIdentifier: "$rc_annual",
        packageType: "ANNUAL",
        periodText: "Yearly",
        price: 99.99,
        pricePerMonthText: "$8.33",
        priceText: "$99.99",
        currencyCode: "USD",
        productId: "ditto_plus_annual",
        tierNumber: 1,
        title: "Ditto Plus Annual",
      },
    ] as MockPurchasePlan[],
    isError: false,
    isLoading: false,
    isPending: false,
    isSuccess: true,
  },
  customerInfoQuery: {
    data: {
      activeSubscriptions: [] as string[],
      managementURL: null as string | null,
      subscriptionsByProductIdentifier: {} as Record<
        string,
        {
          unsubscribeDetectedAt?: string | null
          willRenew?: boolean
        }
      >,
    },
    isError: false,
    isLoading: false,
    isPending: false,
    isSuccess: true,
    refetch: vi.fn(),
  },
  creditPacksQuery: {
    data: {
      packs: [
        {
          id: "credits_10",
          revenueCatProductId: "ditto_credits_10",
          tokens: 10_000_000_000,
          label: "$10 credit pack",
          sortOrder: 1,
        },
      ],
    },
    isError: false,
    isLoading: false,
    isPending: false,
    isSuccess: true,
  },
  creditProductsQuery: {
    data: [
      {
        currencyCode: "USD",
        description: "10B Ditto credits",
        price: 4.99,
        priceText: "$4.99",
        productId: "ditto_credits_10",
        title: "Ditto Credits",
      },
    ],
    isError: false,
    isLoading: false,
    isPending: false,
    isSuccess: true,
  },
  userQuery: {
    data: {
      balance: 0,
      planTier: 0,
      subscriptionStatus: "free",
    } as {
      balance: number
      billingProvider?: "none" | "stripe" | "revenuecat"
      cancelAtPeriodEnd?: boolean
      email?: string
      planTier: number
      stripeCustomerID?: string
      subscriptionStatus: string
      testBalance?: number
      testPlanTier?: number
      testSubscriptionStatus?: string
    },
    isLoading: false,
    isPending: false,
    isSuccess: true,
    refetch: vi.fn(),
  },
  billingResourcesQuery: {
    data: {
      enabled: false,
      status: "unavailable",
      planVersion: "",
      planKey: "",
      planName: "",
      paidSeats: 0,
      periodStart: "",
      periodEnd: "",
      payerScope: "personal",
      payerId: "user-1",
      creditUnitsPerUSD: 1_000_000_000,
      resources: [],
      capacities: [],
      wallet: {
        balance: 0,
        reserved: 0,
        available: 0,
        debt: 0,
        overageEnabled: false,
        spendingBudgetCreditUnits: 0,
      },
      features: {
        review: false,
        customDomains: false,
        remoteControl: false,
      },
    },
    isError: false,
    isLoading: false,
    isPending: false,
    isSuccess: true,
    refetch: vi.fn(() => Promise.resolve({ data: undefined })),
  },
  resourceBillingPlansQuery: {
    data: {
      enabled: false,
      creditUnitsPerUSD: 1_000_000_000,
      plans: [],
    },
    isError: false,
    isLoading: false,
    isPending: false,
    isSuccess: true,
  },
  toast: {
    error: vi.fn(),
    info: vi.fn(),
    success: vi.fn(),
  },
}))

vi.mock("@tanstack/solid-query", async (importOriginal) => {
  const { QueryClient } =
    await importOriginal<typeof import("@tanstack/solid-query")>()
  // useResourceBilling subscribes to the cache, even when the observer
  // provides the only result. Keep one empty cache for these observers.
  const client = new QueryClient()
  return {
    useQueryClient: () => client,
    useQuery: (factory: () => { queryKey: unknown[] }) => {
      const options = factory()
      if (options.queryKey[0] === "revenuecat-customer-info") {
        return mocks.customerInfoQuery
      }
      if (options.queryKey[0] === "creditPacks") return mocks.creditPacksQuery
      if (options.queryKey[0] === "revenuecat-credit-products") {
        return mocks.creditProductsQuery
      }
      if (options.queryKey[0] === "billingResources") {
        return mocks.billingResourcesQuery
      }
      if (options.queryKey[0] === "resourceBillingPlans") {
        return mocks.resourceBillingPlansQuery
      }
      return mocks.plansQuery
    },
  }
})

vi.mock("@/lib/toast", () => ({
  toast: mocks.toast,
}))

vi.mock("@/api/subscriptions", () => ({
  refreshRevenueCatSubscription: mocks.refreshRevenueCatSubscription,
}))

vi.mock("@/api/creditPacks", () => ({
  getCreditPacks: vi.fn(),
  refreshRevenueCatCreditPurchase: mocks.refreshRevenueCatCreditPurchase,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => mocks.authUser,
  }),
}))

vi.mock("@/hooks/useAppStorefront", () => ({
  useAppStorefront: () => ({
    countryCode: () => mocks.storefrontCountryCode,
    isLoading: () => mocks.storefrontLoading,
    isUnavailable: () => mocks.storefrontUnavailable,
    isUSAppStorefront: () =>
      !mocks.storefrontLoading && mocks.storefrontCountryCode === "USA",
  }),
}))

vi.mock("@/hooks/useUser", () => ({
  useUser: () => mocks.userQuery,
}))

vi.mock("@/lib/nativeSubscriptionManagement", () => ({
  showNativeSubscriptionManagement: mocks.showNativeSubscriptionManagement,
}))

vi.mock("@/lib/revenueCatPurchases", () => ({
  getRevenueCatEntitlementId: () => "pro",
  getRevenueCatOwnershipConflictMessage: () =>
    "This Apple purchase is linked to another Ditto account. Sign in to the original Ditto account or contact support.",
  getRevenueCatStoreName: () => "Apple",
  hasRevenueCatCancelledRenewal: mocks.hasRevenueCatCancelledRenewal,
  isRevenueCatOwnershipConflict: (error: unknown) => {
    const candidate = error as {
      code?: string
      payload?: { code?: string }
      userInfo?: { errorCode?: string | number }
    }
    return (
      candidate?.code === "7" ||
      String(candidate?.userInfo?.errorCode ?? "") === "7" ||
      candidate?.payload?.code === "revenuecat_ownership_conflict"
    )
  },
  isRevenueCatPurchaseCancelled: () => false,
  loadRevenueCatCreditProducts: vi.fn(),
  loadRevenueCatCustomerInfo: vi.fn(),
  loadRevenueCatPlans: vi.fn(),
  preflightRevenueCatSubscriptionPurchase:
    mocks.preflightRevenueCatSubscriptionPurchase,
  purchaseRevenueCatCreditProduct: mocks.purchaseRevenueCatCreditProduct,
  purchaseRevenueCatPlan: mocks.purchaseRevenueCatPlan,
  resolveActiveNativeV5Plan: () => null,
  resolveNativeV5PlanKeyForProduct: () => undefined,
  REVENUECAT_OWNERSHIP_CONFLICT_MESSAGE:
    "This Apple purchase is linked to another Ditto account. Sign in to the original Ditto account or contact support.",
  restoreRevenueCatPurchases: mocks.restoreRevenueCatPurchases,
  revenueCatProductIdsMatch: (left?: string | null, right?: string | null) => {
    const a = left?.trim()
    const b = right?.trim()
    if (!a || !b) return false
    if (a === b) return true
    const aColon = a.indexOf(":")
    const bColon = b.indexOf(":")
    const aBase = aColon > 0 ? a.slice(0, aColon).trim() || null : null
    const bBase = bColon > 0 ? b.slice(0, bColon).trim() || null : null
    if (aBase && !bBase) return aBase === b
    if (bBase && !aBase) return bBase === a
    return false
  },
  syncRevenueCatCustomerInfo: mocks.syncRevenueCatCustomerInfo,
}))

describe("NativeRevenueCatBillingCard", () => {
  beforeEach(() => {
    vi.unstubAllEnvs()
    vi.clearAllMocks()
    mocks.customerInfoQuery.data = {
      activeSubscriptions: [],
      managementURL: null,
      subscriptionsByProductIdentifier: {},
    }
    mocks.creditPacksQuery.data = {
      packs: [
        {
          id: "credits_10",
          revenueCatProductId: "ditto_credits_10",
          tokens: 10_000_000_000,
          label: "$10 credit pack",
          sortOrder: 1,
        },
      ],
    }
    mocks.creditPacksQuery.isError = false
    mocks.creditPacksQuery.isLoading = false
    mocks.creditPacksQuery.isPending = false
    mocks.creditProductsQuery.data = [
      {
        currencyCode: "USD",
        description: "10B Ditto credits",
        price: 4.99,
        priceText: "$4.99",
        productId: "ditto_credits_10",
        title: "Ditto Credits",
      },
    ]
    mocks.creditProductsQuery.isError = false
    mocks.creditProductsQuery.isLoading = false
    mocks.creditProductsQuery.isPending = false
    mocks.plansQuery.data = [
      {
        billingPeriod: "monthly",
        description: "Monthly Ditto access",
        id: "default:$rc_monthly:ditto_plus_monthly",
        introOfferText: "7 days free",
        packageIdentifier: "$rc_monthly",
        packageType: "MONTHLY",
        periodText: "Monthly",
        price: 9.99,
        priceText: "$9.99",
        currencyCode: "USD",
        productId: "ditto_plus_monthly",
        tierNumber: 1,
        title: "Ditto Plus",
      },
      {
        billingPeriod: "yearly",
        description: "Yearly Ditto access",
        id: "default:$rc_annual:ditto_plus_annual",
        packageIdentifier: "$rc_annual",
        packageType: "ANNUAL",
        periodText: "Yearly",
        price: 99.99,
        pricePerMonthText: "$8.33",
        priceText: "$99.99",
        currencyCode: "USD",
        productId: "ditto_plus_annual",
        tierNumber: 1,
        title: "Ditto Plus Annual",
      },
    ]
    mocks.storefrontCountryCode = null
    mocks.storefrontLoading = false
    mocks.storefrontUnavailable = true
    mocks.userQuery.data = {
      balance: 0,
      cancelAtPeriodEnd: false,
      planTier: 0,
      subscriptionStatus: "free",
    }
    mocks.userQuery.refetch.mockImplementation(() =>
      Promise.resolve({ data: mocks.userQuery.data })
    )
    mocks.syncRevenueCatCustomerInfo.mockResolvedValue({
      activeSubscriptions: [],
      managementURL: null,
      subscriptionsByProductIdentifier: {},
    })
    mocks.hasRevenueCatCancelledRenewal.mockReturnValue(false)
    mocks.preflightRevenueCatSubscriptionPurchase.mockResolvedValue(undefined)
    mocks.purchaseRevenueCatCreditProduct.mockResolvedValue({
      productIdentifier: "ditto_credits_10",
      purchaseDate: "2026-07-06T12:00:00Z",
      purchaseToken: null,
      transactionIdentifier: "txn_1",
    })
    mocks.refreshRevenueCatCreditPurchase.mockResolvedValue({
      alreadyProcessed: false,
      balance: 10_000_000_000,
      creditedTokens: 10_000_000_000,
    })
    mocks.purchaseRevenueCatPlan.mockResolvedValue({
      customerInfo: {},
      entitlementActive: true,
      productIdentifier: "ditto_plus_annual",
      productActive: true,
      purchaseActive: true,
    })
    mocks.refreshRevenueCatSubscription.mockResolvedValue({})
    mocks.restoreRevenueCatPurchases.mockResolvedValue({
      customerInfo: {},
      entitlementActive: true,
      productIdentifier: "ditto_plus_monthly",
      productActive: true,
      purchaseActive: true,
    })
  })

  it("shows purchase tiers for unsubscribed users", () => {
    mocks.userQuery.data = {
      balance: 2_500_000_000,
      cancelAtPeriodEnd: false,
      planTier: 0,
      subscriptionStatus: "free",
    }

    const { container } = render(() => <NativeRevenueCatBillingCard embedded />)

    expect(
      screen.getByRole("region", { name: "Ditto billing" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("region", { name: "Subscription" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("region", { name: "Top up credits" })
    ).toBeInTheDocument()
    expect(container.querySelector('[data-slot="card"]')).toBeNull()
    expect(screen.getByText("Status").closest(".settings-row")).not.toBeNull()
    expect(screen.getByText("Status")).toBeInTheDocument()
    expect(screen.getByText("Free")).toBeInTheDocument()
    expect(screen.getAllByText("Credits").length).toBeGreaterThan(0)
    expect(screen.getByText("2.500B credits")).toBeInTheDocument()
    expect(screen.getByText("Subscription")).toBeInTheDocument()
    expect(screen.getByText("Ditto Plus")).toBeInTheDocument()
    expect(screen.getByText("$9.99")).toBeInTheDocument()
    expect(screen.getByText("Credits/month")).toBeInTheDocument()
    expect(screen.getByText("5.000B credits")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Monthly" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    expect(screen.getByRole("button", { name: "Yearly" })).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: /Subscribe with Apple/i })
    ).toBeInTheDocument()
    expect(screen.getByText("Top up credits")).toBeInTheDocument()
    expect(screen.getByText("Credit pack")).toBeInTheDocument()
    expect(screen.getByText("$4.99")).toBeInTheDocument()
    expect(screen.getByText("10.000B credits")).toBeInTheDocument()
    expect(screen.queryByText("$10 credit pack")).not.toBeInTheDocument()
  })

  it("blocks Apple checkout when the subscription preflight finds another account's receipt", async () => {
    mocks.preflightRevenueCatSubscriptionPurchase.mockRejectedValue({
      code: "7",
      message: "Receipt already in use",
    })

    render(() => <NativeRevenueCatBillingCard embedded />)

    fireEvent.click(
      screen.getByRole("button", { name: /Subscribe with Apple/i })
    )
    flush()

    await waitFor(() =>
      expect(mocks.toast.error).toHaveBeenCalledWith(
        "This Apple purchase is linked to another Ditto account. Sign in to the original Ditto account or contact support."
      )
    )
    expect(mocks.preflightRevenueCatSubscriptionPurchase).toHaveBeenCalledWith(
      "user-1"
    )
    expect(mocks.purchaseRevenueCatPlan).not.toHaveBeenCalled()
    expect(mocks.refreshRevenueCatSubscription).not.toHaveBeenCalled()
  })

  it("still shows original-account guidance when Apple checkout encounters a receipt race", async () => {
    mocks.purchaseRevenueCatPlan.mockRejectedValue({
      code: "7",
      message: "Receipt already in use",
    })

    render(() => <NativeRevenueCatBillingCard embedded />)

    fireEvent.click(
      screen.getByRole("button", { name: /Subscribe with Apple/i })
    )
    flush()

    await waitFor(() =>
      expect(mocks.toast.error).toHaveBeenCalledWith(
        "This Apple purchase is linked to another Ditto account. Sign in to the original Ditto account or contact support."
      )
    )
    expect(mocks.preflightRevenueCatSubscriptionPurchase).toHaveBeenCalledWith(
      "user-1"
    )
    expect(mocks.refreshRevenueCatSubscription).toHaveBeenCalledOnce()
    expect(mocks.purchaseRevenueCatPlan).toHaveBeenCalledOnce()
  })

  it("blocks Apple checkout when backend preflight rejects receipt ownership", async () => {
    mocks.refreshRevenueCatSubscription.mockRejectedValue(
      Object.assign(new Error("HTTP 409: receipt belongs to another account"), {
        payload: { code: "revenuecat_ownership_conflict" },
      })
    )

    render(() => <NativeRevenueCatBillingCard embedded />)

    fireEvent.click(
      screen.getByRole("button", { name: /Subscribe with Apple/i })
    )
    flush()

    await waitFor(() =>
      expect(mocks.toast.error).toHaveBeenCalledWith(
        "This Apple purchase is linked to another Ditto account. Sign in to the original Ditto account or contact support."
      )
    )
    expect(mocks.preflightRevenueCatSubscriptionPurchase).toHaveBeenCalledWith(
      "user-1"
    )
    expect(mocks.purchaseRevenueCatPlan).not.toHaveBeenCalled()
    expect(mocks.refreshRevenueCatSubscription).toHaveBeenCalledOnce()
  })

  it("finishes subscription ownership preflight before opening Apple checkout", async () => {
    let resolvePreflight: (() => void) | undefined
    mocks.preflightRevenueCatSubscriptionPurchase.mockReturnValue(
      new Promise<void>((resolve) => {
        resolvePreflight = resolve
      })
    )
    mocks.refreshRevenueCatSubscription
      .mockResolvedValueOnce({})
      .mockResolvedValue({
        active: true,
        balance: 5_000_000_000,
        planTier: 1,
        subscriptionStatus: "active",
      })

    render(() => <NativeRevenueCatBillingCard embedded />)

    fireEvent.click(
      screen.getByRole("button", { name: /Subscribe with Apple/i })
    )
    flush()

    await waitFor(() =>
      expect(
        mocks.preflightRevenueCatSubscriptionPurchase
      ).toHaveBeenCalledWith("user-1")
    )
    expect(mocks.refreshRevenueCatSubscription).not.toHaveBeenCalled()
    expect(mocks.purchaseRevenueCatPlan).not.toHaveBeenCalled()

    resolvePreflight?.()

    await waitFor(() =>
      expect(mocks.refreshRevenueCatSubscription).toHaveBeenCalledTimes(2)
    )
    await waitFor(() =>
      expect(mocks.purchaseRevenueCatPlan).toHaveBeenCalledOnce()
    )
    expect(
      mocks.refreshRevenueCatSubscription.mock.invocationCallOrder[0]
    ).toBeLessThan(mocks.purchaseRevenueCatPlan.mock.invocationCallOrder[0])
    await waitFor(() =>
      expect(mocks.toast.success).toHaveBeenCalledWith("Subscription activated")
    )
  })

  it("restores an existing subscription found during preflight without opening Apple checkout", async () => {
    mocks.refreshRevenueCatSubscription.mockResolvedValueOnce({
      active: true,
      balance: 5_000_000_000,
      billingProvider: "revenuecat",
      planTier: 1,
      subscriptionStatus: "active",
    })

    render(() => <NativeRevenueCatBillingCard embedded />)

    fireEvent.click(
      screen.getByRole("button", { name: /Subscribe with Apple/i })
    )
    flush()

    await waitFor(() =>
      expect(mocks.toast.success).toHaveBeenCalledWith(
        "Existing Apple subscription restored"
      )
    )
    expect(mocks.customerInfoQuery.refetch).toHaveBeenCalledOnce()
    expect(mocks.userQuery.refetch).toHaveBeenCalledOnce()
    expect(mocks.purchaseRevenueCatPlan).not.toHaveBeenCalled()
  })

  it("does not show another account's RevenueCat subscription as active after an ownership conflict", async () => {
    mocks.customerInfoQuery.data = {
      activeSubscriptions: ["ditto_plus_monthly"],
      managementURL: "https://apps.apple.com/account/subscriptions",
      subscriptionsByProductIdentifier: {
        ditto_plus_monthly: {
          unsubscribeDetectedAt: null,
          willRenew: true,
        },
      },
    }
    mocks.refreshRevenueCatSubscription.mockRejectedValue(
      Object.assign(new Error("HTTP 409: receipt belongs to another account"), {
        payload: { code: "revenuecat_ownership_conflict" },
      })
    )

    render(() => <NativeRevenueCatBillingCard embedded />)

    expect(screen.getAllByText("Current plan").length).toBeGreaterThan(0)

    fireEvent.click(screen.getByRole("button", { name: "Restore" }))
    flush()

    await waitFor(() =>
      expect(mocks.toast.error).toHaveBeenCalledWith(
        "This Apple purchase is linked to another Ditto account. Sign in to the original Ditto account or contact support."
      )
    )
    expect(screen.queryByText("Subscription active")).toBeNull()
    expect(screen.queryByText("TestFlight purchase active")).toBeNull()
    expect(screen.queryByText("Current plan")).toBeNull()
    expect(
      screen.getByRole("button", { name: /Subscribe with Apple/i })
    ).toBeInTheDocument()
  })

  it("shows original-account guidance when restore finds another account's receipt", async () => {
    mocks.restoreRevenueCatPurchases.mockRejectedValue({
      userInfo: { errorCode: "7" },
    })

    render(() => <NativeRevenueCatBillingCard embedded />)

    fireEvent.click(screen.getByRole("button", { name: "Restore" }))
    flush()

    await waitFor(() =>
      expect(mocks.toast.error).toHaveBeenCalledWith(
        "This Apple purchase is linked to another Ditto account. Sign in to the original Ditto account or contact support."
      )
    )
    expect(mocks.refreshRevenueCatSubscription).not.toHaveBeenCalled()
  })

  it("shows native subscription legal links", () => {
    render(() => <NativeRevenueCatBillingCard embedded />)

    expect(
      screen
        .getByText(/Apple handles payment, plan changes, and cancellation/i)
        .closest("p")
    ).toHaveTextContent(
      "By purchasing, you agree to Apple's standard EULA for iOS apps as well as Ditto's Terms and Privacy Policy."
    )
    const topUpLegal = screen
      .getByText(/^Apple handles payment\./i)
      .closest("p")
    expect(topUpLegal).toHaveTextContent(
      "Apple handles payment. By purchasing, you agree to Apple's standard EULA for iOS apps as well as Ditto's Terms and Privacy Policy."
    )
    expect(topUpLegal).not.toHaveTextContent("plan changes")
    expect(topUpLegal).not.toHaveTextContent("cancellation")
    expect(screen.getAllByRole("link", { name: "EULA" })[0]).toHaveAttribute(
      "href",
      "https://www.apple.com/legal/internet-services/itunes/dev/stdeula/"
    )
    expect(screen.getAllByRole("link", { name: "Terms" })[0]).toHaveAttribute(
      "href",
      "https://heyditto.ai/terms"
    )
    expect(
      screen.getAllByRole("link", { name: "Privacy Policy" })[0]
    ).toHaveAttribute("href", "https://heyditto.ai/privacy")
  })

  it("disambiguates bare non-US dollar prices", () => {
    mocks.plansQuery.data = [
      {
        billingPeriod: "monthly",
        description: "Monthly Ditto access",
        id: "default:$rc_monthly:ditto_plus_monthly",
        introOfferText: "7 days free",
        packageIdentifier: "$rc_monthly",
        packageType: "MONTHLY",
        periodText: "Monthly",
        price: 12.99,
        priceText: "$12.99",
        currencyCode: "CAD",
        productId: "ditto_plus_monthly",
        tierNumber: 1,
        title: "Ditto Plus",
      },
      {
        billingPeriod: "yearly",
        description: "Yearly Ditto access",
        id: "default:$rc_annual:ditto_plus_annual",
        packageIdentifier: "$rc_annual",
        packageType: "ANNUAL",
        periodText: "Yearly",
        price: 129.99,
        priceText: "$129.99",
        pricePerMonthText: "$10.83",
        currencyCode: "CAD",
        productId: "ditto_plus_annual",
        tierNumber: 1,
        title: "Ditto Plus Annual",
      },
    ]

    render(() => <NativeRevenueCatBillingCard embedded />)

    expect(screen.getByText("$12.99 CAD")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Yearly" }))
    flush()

    expect(screen.getByText("$129.99 CAD")).toBeInTheDocument()
    expect(screen.getByText("$10.83 CAD / month")).toBeInTheDocument()
  })

  it("shows TestFlight balance separately from real billing state in test environments", async () => {
    mocks.userQuery.data = {
      balance: 0,
      cancelAtPeriodEnd: false,
      email: "customer@example.com",
      planTier: 0,
      subscriptionStatus: "free",
      testBalance: 5_000_000_000,
      testPlanTier: 1,
      testSubscriptionStatus: "active",
    }
    mocks.customerInfoQuery.data = {
      activeSubscriptions: [],
      managementURL: "https://apps.apple.com/account/subscriptions",
      subscriptionsByProductIdentifier: {},
    }

    render(() => <NativeRevenueCatBillingCard embedded />)

    expect(screen.getByText("Free")).toBeInTheDocument()
    expect(screen.getByText("Status - TestFlight")).toBeInTheDocument()
    expect(screen.getByText("Ditto Plus - TestFlight")).toBeInTheDocument()
    expect(screen.getAllByText("Credits").length).toBeGreaterThan(0)
    expect(screen.getByText("Test Credits")).toBeInTheDocument()
    expect(screen.getAllByText("5.000B credits").length).toBeGreaterThan(0)
    expect(screen.getByText("TestFlight purchase active")).toBeInTheDocument()
    expect(screen.getByText("Ditto Plus - Monthly")).toBeInTheDocument()
    expect(
      screen
        .getAllByRole("button", { name: /TestFlight active/i })
        .some((button) => button.hasAttribute("disabled"))
    ).toBe(true)
    expect(
      screen.getByRole("button", { name: /Cancel subscription/i })
    ).toBeInTheDocument()

    fireEvent.click(
      screen.getByRole("button", { name: /Cancel subscription/i })
    )
    flush()

    expect(mocks.showNativeSubscriptionManagement).not.toHaveBeenCalled()
    expect(screen.getByText("Cancel subscription?")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: /Continue to Apple/i }))
    flush()

    await waitFor(() =>
      expect(mocks.showNativeSubscriptionManagement).toHaveBeenCalledOnce()
    )
  })

  it("hides TestFlight billing fields in production", () => {
    vi.stubEnv("DEV", false)
    vi.stubEnv("MODE", "production")
    mocks.userQuery.data = {
      balance: 0,
      cancelAtPeriodEnd: false,
      email: "customer@example.com",
      planTier: 0,
      subscriptionStatus: "free",
      testBalance: 5_000_000_000,
      testPlanTier: 1,
      testSubscriptionStatus: "active",
    }

    render(() => <NativeRevenueCatBillingCard embedded />)

    expect(screen.getByText("Free")).toBeInTheDocument()
    expect(screen.queryByText("Status - TestFlight")).toBeNull()
    expect(screen.queryByText("Flex - TestFlight")).toBeNull()
    expect(screen.queryByText("Test Credits")).toBeNull()
    expect(screen.queryByText("TestFlight purchase active")).toBeNull()
    expect(
      screen.getByRole("button", { name: /Subscribe with Apple/i })
    ).toBeInTheDocument()
  })

  it("shows generic TestFlight status when backend tier is missing on native", () => {
    mocks.userQuery.data = {
      balance: 0,
      cancelAtPeriodEnd: false,
      email: "reviewer@omniaura.ai",
      planTier: 0,
      subscriptionStatus: "free",
      testBalance: 5_000_000_000,
      testPlanTier: 0,
      testSubscriptionStatus: "active",
    }
    mocks.customerInfoQuery.data = {
      activeSubscriptions: [],
      managementURL: "https://apps.apple.com/account/subscriptions",
      subscriptionsByProductIdentifier: {},
    }

    render(() => <NativeRevenueCatBillingCard embedded />)

    expect(screen.getByText("Status - TestFlight")).toBeInTheDocument()
    expect(screen.getByText("TestFlight")).toBeInTheDocument()
    expect(screen.queryByText("Flex - TestFlight")).toBeNull()
  })

  it("shows top-up-only test credits without locking subscription tiers", () => {
    mocks.userQuery.data = {
      balance: 0,
      cancelAtPeriodEnd: false,
      email: "reviewer@omniaura.ai",
      planTier: 0,
      subscriptionStatus: "free",
      testBalance: 10_000_000_000,
      testPlanTier: 0,
      testSubscriptionStatus: "none",
    }
    mocks.customerInfoQuery.data = {
      activeSubscriptions: [],
      managementURL: "https://apps.apple.com/account/subscriptions",
      subscriptionsByProductIdentifier: {},
    }

    render(() => <NativeRevenueCatBillingCard embedded />)

    expect(screen.queryByText("Status - TestFlight")).toBeNull()
    expect(screen.queryByText("TestFlight purchase active")).toBeNull()
    expect(screen.getByText("Test Credits")).toBeInTheDocument()
    expect(screen.getAllByText("10.000B credits").length).toBeGreaterThan(0)
    expect(
      screen.getByRole("button", { name: /Subscribe with Apple/i })
    ).not.toBeDisabled()
    expect(
      screen.getByRole("button", { name: /Purchase with Apple/i })
    ).not.toBeDisabled()
  })

  it("allows TestFlight plan changes to mirror production upgrades", async () => {
    mocks.userQuery.data = {
      balance: 0,
      cancelAtPeriodEnd: false,
      email: "reviewer@omniaura.ai",
      planTier: 0,
      subscriptionStatus: "free",
      testBalance: 5_000_000_000,
      testPlanTier: 1,
      testSubscriptionStatus: "active",
    }
    mocks.customerInfoQuery.data = {
      activeSubscriptions: [],
      managementURL: "https://apps.apple.com/account/subscriptions",
      subscriptionsByProductIdentifier: {},
    }
    mocks.refreshRevenueCatSubscription.mockResolvedValue({
      testActive: true,
      testBalance: 10_000_000_000,
      testPlanTier: 1,
      testSubscriptionStatus: "active",
    })

    render(() => <NativeRevenueCatBillingCard embedded />)

    fireEvent.click(screen.getByRole("button", { name: "Yearly" }))
    flush()

    const primaryAction = screen.getByRole("button", {
      name: /Schedule change/i,
    })
    expect(primaryAction).not.toBeDisabled()
    fireEvent.click(primaryAction)
    flush()

    await waitFor(() =>
      expect(mocks.purchaseRevenueCatPlan).toHaveBeenCalledWith(
        "user-1",
        "default:$rc_annual:ditto_plus_annual"
      )
    )
    await waitFor(
      () =>
        expect(mocks.toast.success).toHaveBeenCalledWith(
          "TestFlight purchase verified"
        ),
      { timeout: 7000 }
    )
  })

  it("switches between monthly and yearly tiers", () => {
    render(() => <NativeRevenueCatBillingCard embedded />)

    fireEvent.click(screen.getByRole("button", { name: "Yearly" }))
    flush()

    expect(screen.getByText("Ditto Plus Annual")).toBeInTheDocument()
    expect(screen.getByText("$99.99")).toBeInTheDocument()
    expect(screen.getByText("$8.33 / month")).toBeInTheDocument()
    expect(screen.getByText("Credits/year")).toBeInTheDocument()
    expect(screen.getByText("50.000B credits")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Yearly" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
  })

  it("shows purchase tiers and management actions for subscribed users", async () => {
    mocks.userQuery.data = {
      balance: 0,
      billingProvider: "revenuecat",
      cancelAtPeriodEnd: false,
      planTier: 1,
      stripeCustomerID: "cus_stale",
      subscriptionStatus: "active",
    }
    mocks.customerInfoQuery.data = {
      activeSubscriptions: ["ditto_plus_monthly"],
      managementURL: "https://apps.apple.com/account/subscriptions",
      subscriptionsByProductIdentifier: {
        ditto_plus_monthly: {
          unsubscribeDetectedAt: null,
          willRenew: true,
        },
      },
    }

    render(() => <NativeRevenueCatBillingCard embedded />)

    expect(screen.getByText("Subscription active")).toBeInTheDocument()
    expect(screen.getByText("Ditto Plus - Monthly")).toBeInTheDocument()
    expect(screen.getByText("Ditto Plus")).toBeInTheDocument()
    expect(screen.getAllByText("Current plan").length).toBeGreaterThan(0)
    expect(
      screen.queryByRole("button", { name: /Subscribe with Apple/i })
    ).toBeNull()
    expect(
      screen.getByRole("button", { name: /Cancel subscription/i })
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /Restore/i })).toBeInTheDocument()

    fireEvent.click(
      screen.getByRole("button", { name: /Cancel subscription/i })
    )
    flush()

    expect(mocks.showNativeSubscriptionManagement).not.toHaveBeenCalled()
    expect(screen.getByText("Cancel subscription?")).toBeInTheDocument()
    expect(screen.getByText("Keep subscription")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: /Continue to Apple/i }))
    flush()

    await waitFor(() =>
      expect(mocks.showNativeSubscriptionManagement).toHaveBeenCalledOnce()
    )
    await waitFor(() =>
      expect(mocks.syncRevenueCatCustomerInfo).toHaveBeenCalledWith(
        "user-1",
        "subscription management"
      )
    )
    await waitFor(() =>
      expect(mocks.refreshRevenueCatSubscription).toHaveBeenCalledOnce()
    )
    expect(mocks.refreshRevenueCatSubscription.mock.calls[0]).toEqual([])
    expect(mocks.userQuery.refetch).toHaveBeenCalled()
  })

  it("accepts a deferred same-tier yearly change when backend refresh has not caught up", async () => {
    mocks.userQuery.data = {
      balance: 0,
      cancelAtPeriodEnd: false,
      planTier: 1,
      subscriptionStatus: "active",
    }
    mocks.customerInfoQuery.data = {
      activeSubscriptions: ["ditto_plus_monthly"],
      managementURL: null,
      subscriptionsByProductIdentifier: {
        ditto_plus_monthly: {
          unsubscribeDetectedAt: null,
          willRenew: true,
        },
      },
    }
    mocks.refreshRevenueCatSubscription.mockRejectedValue(
      new Error("refresh failed")
    )
    mocks.purchaseRevenueCatPlan.mockResolvedValue({
      customerInfo: {
        activeSubscriptions: ["ditto_plus_monthly"],
        subscriptionsByProductIdentifier: {
          ditto_plus_monthly: {
            unsubscribeDetectedAt: null,
            willRenew: true,
          },
        },
      },
      entitlementActive: true,
      productIdentifier: "ditto_plus_annual",
      productActive: false,
      purchaseActive: true,
    })
    mocks.userQuery.refetch.mockImplementation(() =>
      Promise.resolve({ data: mocks.userQuery.data })
    )

    render(() => <NativeRevenueCatBillingCard embedded />)

    fireEvent.click(screen.getByRole("button", { name: "Yearly" }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: /Schedule change/i }))
    flush()

    await waitFor(
      () =>
        expect(mocks.toast.success).toHaveBeenCalledWith(
          "Subscription change submitted"
        ),
      { timeout: 7000 }
    )
    expect(mocks.toast.error).not.toHaveBeenCalled()
    expect(screen.getByText("Subscription scheduled")).toBeInTheDocument()
    expect(mocks.refreshRevenueCatSubscription).toHaveBeenCalledTimes(4)
  })

  it("marks a deferred yearly switch as scheduled and keeps the current plan ending", async () => {
    mocks.userQuery.data = {
      balance: 0,
      billingProvider: "revenuecat",
      cancelAtPeriodEnd: false,
      planTier: 1,
      subscriptionStatus: "active",
    }
    mocks.customerInfoQuery.data = {
      activeSubscriptions: ["ditto_plus_monthly"],
      managementURL: "https://apps.apple.com/account/subscriptions",
      subscriptionsByProductIdentifier: {
        ditto_plus_monthly: {
          unsubscribeDetectedAt: null,
          willRenew: true,
        },
      },
    }
    mocks.purchaseRevenueCatPlan.mockResolvedValue({
      customerInfo: {
        activeSubscriptions: ["ditto_plus_monthly"],
        subscriptionsByProductIdentifier: {
          ditto_plus_monthly: {
            unsubscribeDetectedAt: null,
            willRenew: true,
          },
        },
      },
      entitlementActive: true,
      productIdentifier: "ditto_plus_annual",
      productActive: false,
      purchaseActive: true,
    })
    mocks.refreshRevenueCatSubscription.mockResolvedValue({
      active: true,
      balance: 0,
      planTier: 1,
      subscriptionStatus: "active",
    })
    mocks.userQuery.refetch.mockImplementation(() =>
      Promise.resolve({ data: mocks.userQuery.data })
    )

    render(() => <NativeRevenueCatBillingCard embedded />)

    fireEvent.click(screen.getByRole("button", { name: "Yearly" }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: /Schedule change/i }))
    flush()

    await waitFor(
      () =>
        expect(mocks.toast.success).toHaveBeenCalledWith(
          "Subscription change submitted"
        ),
      { timeout: 7000 }
    )
    expect(screen.getByText("Subscription scheduled")).toBeInTheDocument()
    expect(
      screen.getByText(
        "You'll switch to Ditto Plus Annual - Yearly when your current Apple subscription period ends."
      )
    ).toBeInTheDocument()
    expect(screen.getAllByText("Scheduled").length).toBeGreaterThan(0)
    expect(screen.getAllByText("Subscription ending").length).toBeGreaterThan(0)
    expect(
      screen
        .getAllByRole("button", { name: /Scheduled/i })
        .some((button) => button.hasAttribute("disabled"))
    ).toBe(true)

    fireEvent.click(screen.getByRole("button", { name: "Monthly" }))
    flush()

    expect(screen.getByText("Ending")).toBeInTheDocument()
    expect(screen.queryByText("Current")).toBeNull()
  })

  it("does not show an entitlement error for same-tier changes while RevenueCat sync catches up", async () => {
    mocks.userQuery.data = {
      balance: 0,
      billingProvider: "revenuecat",
      cancelAtPeriodEnd: false,
      planTier: 1,
      subscriptionStatus: "active",
    }
    mocks.customerInfoQuery.data = {
      activeSubscriptions: ["ditto_plus_monthly"],
      managementURL: "https://apps.apple.com/account/subscriptions",
      subscriptionsByProductIdentifier: {
        ditto_plus_monthly: {
          unsubscribeDetectedAt: null,
          willRenew: true,
        },
      },
    }
    mocks.purchaseRevenueCatPlan.mockResolvedValue({
      customerInfo: {
        activeSubscriptions: ["ditto_plus_annual"],
        subscriptionsByProductIdentifier: {
          ditto_plus_annual: {
            unsubscribeDetectedAt: null,
            willRenew: true,
          },
        },
      },
      entitlementActive: false,
      productIdentifier: "ditto_plus_annual",
      productActive: true,
      purchaseActive: true,
    })
    mocks.refreshRevenueCatSubscription.mockResolvedValue({
      active: true,
      balance: 0,
      planTier: 1,
      subscriptionStatus: "active",
    })
    mocks.userQuery.refetch.mockImplementation(() =>
      Promise.resolve({ data: mocks.userQuery.data })
    )

    render(() => <NativeRevenueCatBillingCard embedded />)

    fireEvent.click(screen.getByRole("button", { name: "Yearly" }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: /Schedule change/i }))
    flush()

    await waitFor(
      () =>
        expect(mocks.toast.success).toHaveBeenCalledWith(
          "Subscription change submitted"
        ),
      { timeout: 7000 }
    )
    expect(mocks.toast.error).not.toHaveBeenCalled()
    expect(screen.getByText("Subscription scheduled")).toBeInTheDocument()
  })

  it("treats lower-tier Apple product changes as scheduled when the new SKU is deferred", async () => {
    mocks.plansQuery.data = [
      {
        billingPeriod: "monthly",
        description: "Spark monthly access",
        id: "default:spark_monthly:spark_ditto_monthly",
        packageIdentifier: "spark_monthly",
        packageType: "CUSTOM",
        periodText: "Monthly",
        price: 5,
        priceText: "$5.00",
        currencyCode: "USD",
        productId: "spark_ditto_monthly",
        tierNumber: 1,
        title: "Spark Ditto",
      },
      {
        billingPeriod: "monthly",
        description: "Hero monthly access",
        id: "default:hero_monthly:hero_ditto_monthly",
        packageIdentifier: "hero_monthly",
        packageType: "CUSTOM",
        periodText: "Monthly",
        price: 20,
        priceText: "$20.00",
        currencyCode: "USD",
        productId: "hero_ditto_monthly",
        tierNumber: 3,
        title: "Hero Ditto",
      },
      {
        billingPeriod: "yearly",
        description: "Spark yearly access",
        id: "default:spark_yearly:spark_ditto_yearly",
        packageIdentifier: "spark_yearly",
        packageType: "CUSTOM",
        periodText: "Yearly",
        price: 50,
        pricePerMonthText: "$4.17",
        priceText: "$50.00",
        currencyCode: "USD",
        productId: "spark_ditto_yearly",
        tierNumber: 1,
        title: "Spark Ditto Annual",
      },
      {
        billingPeriod: "yearly",
        description: "Hero yearly access",
        id: "default:hero_yearly:hero_ditto_yearly",
        packageIdentifier: "hero_yearly",
        packageType: "CUSTOM",
        periodText: "Yearly",
        price: 200,
        pricePerMonthText: "$16.67",
        priceText: "$200.00",
        currencyCode: "USD",
        productId: "hero_ditto_yearly",
        tierNumber: 3,
        title: "Hero Ditto Annual",
      },
    ]
    mocks.userQuery.data = {
      balance: 20_000_000_000,
      billingProvider: "revenuecat",
      cancelAtPeriodEnd: false,
      planTier: 3,
      subscriptionStatus: "active",
    }
    mocks.customerInfoQuery.data = {
      activeSubscriptions: ["hero_ditto_monthly"],
      managementURL: "https://apps.apple.com/account/subscriptions",
      subscriptionsByProductIdentifier: {
        hero_ditto_monthly: {
          unsubscribeDetectedAt: null,
          willRenew: true,
        },
      },
    }
    mocks.purchaseRevenueCatPlan.mockResolvedValue({
      customerInfo: {
        activeSubscriptions: ["hero_ditto_monthly"],
        subscriptionsByProductIdentifier: {
          hero_ditto_monthly: {
            unsubscribeDetectedAt: null,
            willRenew: true,
          },
        },
      },
      entitlementActive: true,
      productIdentifier: "spark_ditto_yearly",
      productActive: false,
      purchaseActive: true,
    })
    mocks.refreshRevenueCatSubscription.mockResolvedValue({
      active: true,
      balance: 20_000_000_000,
      planTier: 3,
      subscriptionStatus: "active",
    })
    mocks.userQuery.refetch.mockImplementation(() =>
      Promise.resolve({ data: mocks.userQuery.data })
    )

    render(() => <NativeRevenueCatBillingCard embedded />)

    fireEvent.click(screen.getByRole("button", { name: "Yearly" }))
    flush()
    fireEvent.click(
      screen.getByRole("button", {
        name: /Legacy tier 1 Spark Ditto/i,
      })
    )
    flush()
    const primaryAction = screen.getByRole("button", {
      name: /Schedule downgrade/i,
    })
    expect(primaryAction).not.toBeDisabled()
    fireEvent.click(primaryAction)
    flush()

    await waitFor(
      () =>
        expect(mocks.purchaseRevenueCatPlan).toHaveBeenCalledWith(
          "user-1",
          "default:spark_yearly:spark_ditto_yearly"
        ),
      { timeout: 7000 }
    )
    await waitFor(
      () =>
        expect(mocks.toast.success).toHaveBeenCalledWith(
          "Subscription change submitted"
        ),
      { timeout: 7000 }
    )
    expect(mocks.toast.error).not.toHaveBeenCalled()
    expect(screen.getByText("Subscription scheduled")).toBeInTheDocument()
    expect(
      screen.getByText(
        "You'll switch to Spark Ditto Annual - Yearly when your current Apple subscription period ends."
      )
    ).toBeInTheDocument()
    expect(screen.getAllByText("Scheduled").length).toBeGreaterThan(0)
    expect(screen.getAllByText("Subscription ending").length).toBeGreaterThan(0)
  })

  it("retries purchase confirmation until TestFlight credits appear from refresh", async () => {
    mocks.userQuery.data = {
      balance: 0,
      cancelAtPeriodEnd: false,
      email: "reviewer@omniaura.ai",
      planTier: 0,
      subscriptionStatus: "free",
    }
    mocks.refreshRevenueCatSubscription
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({
        testActive: true,
        testBalance: 0,
        testPlanTier: 1,
        testSubscriptionStatus: "active",
      })
      .mockResolvedValueOnce({
        testActive: true,
        testBalance: 5_000_000_000,
        testPlanTier: 1,
        testSubscriptionStatus: "active",
      })
    mocks.userQuery.refetch.mockImplementation(() =>
      Promise.resolve({ data: mocks.userQuery.data })
    )

    render(() => <NativeRevenueCatBillingCard embedded />)

    fireEvent.click(
      screen.getByRole("button", { name: /Subscribe with Apple/i })
    )
    flush()

    await waitFor(
      () =>
        expect(mocks.toast.success).toHaveBeenCalledWith(
          "TestFlight purchase verified"
        ),
      { timeout: 7000 }
    )
    expect(screen.getByText("Test Credits")).toBeInTheDocument()
    expect(screen.getAllByText("5.000B credits").length).toBeGreaterThan(0)
    expect(mocks.purchaseRevenueCatPlan).toHaveBeenCalledOnce()
    expect(mocks.syncRevenueCatCustomerInfo).toHaveBeenCalledWith(
      "user-1",
      "purchase confirmation"
    )
    expect(mocks.syncRevenueCatCustomerInfo).toHaveBeenCalledTimes(2)
    expect(mocks.refreshRevenueCatSubscription).toHaveBeenCalledTimes(3)
  })

  it("updates displayed TestFlight credits after a top-up when subscription patch is stale", async () => {
    mocks.userQuery.data = {
      balance: 0,
      cancelAtPeriodEnd: false,
      email: "reviewer@omniaura.ai",
      planTier: 0,
      subscriptionStatus: "free",
    }
    mocks.refreshRevenueCatSubscription
      .mockResolvedValueOnce({})
      .mockResolvedValue({
        testActive: true,
        testBalance: 5_000_000_000,
        testPlanTier: 1,
        testSubscriptionStatus: "active",
      })
    let refetchCount = 0
    mocks.userQuery.refetch.mockImplementation(() => {
      refetchCount += 1
      if (refetchCount >= 2) {
        mocks.userQuery.data = {
          balance: 0,
          cancelAtPeriodEnd: false,
          email: "reviewer@omniaura.ai",
          planTier: 0,
          subscriptionStatus: "free",
          testBalance: 15_000_000_000,
          testPlanTier: 1,
          testSubscriptionStatus: "active",
        }
      }
      return Promise.resolve({ data: mocks.userQuery.data })
    })
    mocks.refreshRevenueCatCreditPurchase.mockResolvedValue({
      alreadyProcessed: false,
      balance: 0,
      creditedTokens: 10_000_000_000,
      testBalance: 15_000_000_000,
    })

    render(() => <NativeRevenueCatBillingCard embedded />)

    fireEvent.click(
      screen.getByRole("button", { name: /Subscribe with Apple/i })
    )
    flush()

    await waitFor(() =>
      expect(mocks.toast.success).toHaveBeenCalledWith(
        "TestFlight purchase verified"
      )
    )
    expect(screen.getByText("Test Credits")).toBeInTheDocument()
    expect(screen.getAllByText("5.000B credits").length).toBeGreaterThan(0)
    mocks.preflightRevenueCatSubscriptionPurchase.mockClear()

    fireEvent.click(
      screen.getByRole("button", { name: /Purchase with Apple/i })
    )
    flush()

    await waitFor(() =>
      expect(mocks.toast.success).toHaveBeenCalledWith("Credits added")
    )
    expect(screen.getAllByText("15.000B credits").length).toBeGreaterThan(0)
    expect(mocks.preflightRevenueCatSubscriptionPurchase).not.toHaveBeenCalled()
  })

  it("confirms TestFlight purchases from backend sandbox state", async () => {
    mocks.userQuery.data = {
      balance: 0,
      cancelAtPeriodEnd: false,
      email: "reviewer@omniaura.ai",
      planTier: 0,
      subscriptionStatus: "free",
    }
    mocks.refreshRevenueCatSubscription
      .mockResolvedValueOnce({})
      .mockResolvedValue({
        testActive: true,
        testPlanTier: 1,
        testSubscriptionStatus: "active",
      })
    mocks.userQuery.refetch.mockImplementation(() => {
      mocks.userQuery.data = {
        balance: 0,
        cancelAtPeriodEnd: false,
        email: "reviewer@omniaura.ai",
        planTier: 0,
        subscriptionStatus: "free",
        testBalance: 5_000_000_000,
        testPlanTier: 1,
        testSubscriptionStatus: "active",
      }
      return Promise.resolve({ data: mocks.userQuery.data })
    })

    render(() => <NativeRevenueCatBillingCard embedded />)

    fireEvent.click(
      screen.getByRole("button", { name: /Subscribe with Apple/i })
    )
    flush()

    await waitFor(() =>
      expect(mocks.toast.success).toHaveBeenCalledWith(
        "TestFlight purchase verified"
      )
    )
    expect(mocks.purchaseRevenueCatPlan).toHaveBeenCalledOnce()
    expect(mocks.refreshRevenueCatSubscription.mock.calls[0]).toEqual([])
  })

  it("syncs backend cancellation after Apple disables renewal", async () => {
    const cancelledCustomerInfo = {
      activeSubscriptions: ["ditto_plus_monthly"],
      managementURL: null,
      subscriptionsByProductIdentifier: {
        ditto_plus_monthly: {
          unsubscribeDetectedAt: "2026-06-18T12:00:00Z",
          willRenew: false,
        },
      },
    }
    mocks.userQuery.data = {
      balance: 0,
      cancelAtPeriodEnd: false,
      planTier: 1,
      subscriptionStatus: "active",
    }
    mocks.customerInfoQuery.data = {
      activeSubscriptions: ["ditto_plus_monthly"],
      managementURL: null,
      subscriptionsByProductIdentifier: {
        ditto_plus_monthly: {
          unsubscribeDetectedAt: null,
          willRenew: true,
        },
      },
    }
    mocks.syncRevenueCatCustomerInfo.mockResolvedValue(cancelledCustomerInfo)
    mocks.hasRevenueCatCancelledRenewal.mockReturnValue(true)
    mocks.userQuery.refetch.mockImplementation(() => {
      mocks.userQuery.data = {
        balance: 0,
        cancelAtPeriodEnd: true,
        planTier: 1,
        subscriptionStatus: "active",
      }
      return Promise.resolve({ data: mocks.userQuery.data })
    })

    render(() => <NativeRevenueCatBillingCard embedded />)

    fireEvent.click(
      screen.getByRole("button", { name: /Cancel subscription/i })
    )
    flush()
    fireEvent.click(screen.getByRole("button", { name: /Continue to Apple/i }))
    flush()

    await waitFor(() =>
      expect(mocks.syncRevenueCatCustomerInfo).toHaveBeenCalledWith(
        "user-1",
        "subscription management"
      )
    )
    expect(mocks.hasRevenueCatCancelledRenewal).toHaveBeenCalledWith(
      cancelledCustomerInfo
    )
    await waitFor(() =>
      expect(mocks.refreshRevenueCatSubscription).toHaveBeenCalledOnce()
    )
    expect(mocks.refreshRevenueCatSubscription.mock.calls[0]).toEqual([])
    expect(mocks.userQuery.refetch).toHaveBeenCalled()
  })

  it("shows a RevenueCat-active cancelled sandbox purchase as ending after backend clears test state", () => {
    mocks.userQuery.data = {
      balance: 0,
      cancelAtPeriodEnd: false,
      planTier: 0,
      subscriptionStatus: "free",
      testBalance: 5_000_000_000,
      testPlanTier: 0,
      testSubscriptionStatus: "none",
    }
    mocks.customerInfoQuery.data = {
      activeSubscriptions: ["ditto_plus_annual"],
      managementURL: null,
      subscriptionsByProductIdentifier: {
        ditto_plus_annual: {
          unsubscribeDetectedAt: "2026-06-18T12:00:00Z",
          willRenew: false,
        },
      },
    }
    mocks.hasRevenueCatCancelledRenewal.mockReturnValue(true)

    render(() => <NativeRevenueCatBillingCard embedded />)

    expect(screen.queryByText("TestFlight purchase active")).toBeNull()
    expect(screen.getAllByText("Subscription ending").length).toBeGreaterThan(0)
    expect(screen.getByText("Ditto Plus Annual - Yearly")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: /Schedule change/i })
    ).not.toBeDisabled()
    expect(
      screen.queryByRole("button", { name: /Cancel subscription/i })
    ).toBeNull()
  })

  it("allows active canceled subscriptions to resume the current plan", async () => {
    mocks.userQuery.data = {
      balance: 0,
      cancelAtPeriodEnd: true,
      planTier: 1,
      subscriptionStatus: "active",
    }
    mocks.customerInfoQuery.data = {
      activeSubscriptions: ["ditto_plus_monthly"],
      managementURL: null,
      subscriptionsByProductIdentifier: {
        ditto_plus_monthly: {
          unsubscribeDetectedAt: "2026-06-18T12:00:00Z",
          willRenew: false,
        },
      },
    }

    render(() => <NativeRevenueCatBillingCard embedded />)

    expect(screen.getAllByText("Subscription ending").length).toBeGreaterThan(0)
    expect(screen.getByText("Ending")).toBeInTheDocument()
    expect(screen.queryByText("Current")).toBeNull()
    expect(screen.queryByText("Current plan")).toBeNull()

    const primaryAction = screen.getByRole("button", {
      name: /Resume subscription/i,
    })
    expect(primaryAction).not.toBeDisabled()

    fireEvent.click(primaryAction)
    flush()

    await waitFor(() =>
      expect(mocks.purchaseRevenueCatPlan).toHaveBeenCalledWith(
        "user-1",
        "default:$rc_monthly:ditto_plus_monthly"
      )
    )
  })

  it("uses the backend cancellation flag when RevenueCat renewal info is stale", () => {
    mocks.userQuery.data = {
      balance: 0,
      cancelAtPeriodEnd: true,
      planTier: 1,
      subscriptionStatus: "active",
    }
    mocks.customerInfoQuery.data = {
      activeSubscriptions: ["ditto_plus_monthly"],
      managementURL: null,
      subscriptionsByProductIdentifier: {
        ditto_plus_monthly: {
          unsubscribeDetectedAt: null,
          willRenew: true,
        },
      },
    }

    render(() => <NativeRevenueCatBillingCard embedded />)

    expect(screen.getAllByText("Subscription ending").length).toBeGreaterThan(0)
    expect(screen.getByText("Ending")).toBeInTheDocument()
    expect(screen.queryByText("Current")).toBeNull()
    expect(screen.queryByText("Current plan")).toBeNull()
  })

  it("auto-syncs the backend when RevenueCat already shows renewal disabled", async () => {
    mocks.userQuery.data = {
      balance: 0,
      cancelAtPeriodEnd: false,
      planTier: 1,
      subscriptionStatus: "active",
    }
    mocks.customerInfoQuery.data = {
      activeSubscriptions: ["ditto_plus_monthly"],
      managementURL: null,
      subscriptionsByProductIdentifier: {
        ditto_plus_monthly: {
          unsubscribeDetectedAt: "2026-06-18T12:00:00Z",
          willRenew: false,
        },
      },
    }
    mocks.hasRevenueCatCancelledRenewal.mockReturnValue(true)
    mocks.userQuery.refetch.mockImplementation(() => {
      mocks.userQuery.data = {
        balance: 0,
        cancelAtPeriodEnd: true,
        planTier: 1,
        subscriptionStatus: "active",
      }
      return Promise.resolve({ data: mocks.userQuery.data })
    })

    render(() => <NativeRevenueCatBillingCard embedded />)

    await waitFor(() =>
      expect(mocks.refreshRevenueCatSubscription).toHaveBeenCalledOnce()
    )
    expect(mocks.refreshRevenueCatSubscription.mock.calls[0]).toEqual([])
    expect(mocks.userQuery.refetch).toHaveBeenCalled()
  })

  it("shows only balance for active web subscriptions outside the US storefront", () => {
    mocks.userQuery.data = {
      balance: 5_000_000_000,
      billingProvider: "stripe",
      cancelAtPeriodEnd: false,
      planTier: 2,
      stripeCustomerID: "cus_test",
      subscriptionStatus: "active",
    }

    render(() => <NativeRevenueCatBillingCard embedded />)

    expect(screen.getByText("Balance")).toBeInTheDocument()
    expect(screen.getByText("$5.00")).toBeInTheDocument()
    expect(screen.queryByText("Status")).not.toBeInTheDocument()
    expect(screen.queryByText("Active")).not.toBeInTheDocument()
    expect(
      screen.queryByText("Billing managed on the web")
    ).not.toBeInTheDocument()
    expect(
      screen.queryByText("Manage your existing subscription on the web.")
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("link", { name: /Open web billing/i })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /Subscribe with Apple/i })
    ).toBeNull()
    expect(
      screen.queryByRole("button", { name: /Cancel subscription/i })
    ).toBeNull()
  })

  it("shows web subscription management for active web subscriptions in the US storefront", () => {
    mocks.storefrontCountryCode = "USA"
    mocks.storefrontUnavailable = false
    mocks.userQuery.data = {
      balance: 5_000_000_000,
      billingProvider: "stripe",
      cancelAtPeriodEnd: false,
      planTier: 2,
      stripeCustomerID: "cus_test",
      subscriptionStatus: "active",
    }

    render(() => <NativeRevenueCatBillingCard embedded />)

    expect(screen.getByText("Balance")).toBeInTheDocument()
    expect(screen.getByText("$5.00")).toBeInTheDocument()
    expect(screen.queryByText("Status")).not.toBeInTheDocument()
    expect(screen.queryByText("Active")).not.toBeInTheDocument()
    expect(screen.getByText("Billing managed on the web")).toBeInTheDocument()
    expect(
      screen.getByText("Manage your existing subscription on the web.")
    ).toBeInTheDocument()
    const webBillingLink = screen.getByRole("link", {
      name: /Open web billing/i,
    })
    expect(webBillingLink).toHaveAttribute("target", "_blank")
    expect(
      screen.queryByRole("button", { name: /Subscribe with Apple/i })
    ).toBeNull()
    expect(
      screen.queryByRole("button", { name: /Cancel subscription/i })
    ).toBeNull()
  })

  it("shows Apple and neutral web purchase options for unsubscribed US storefront users", () => {
    mocks.storefrontCountryCode = "USA"
    mocks.storefrontUnavailable = false
    mocks.userQuery.data = {
      balance: 0,
      cancelAtPeriodEnd: false,
      planTier: 0,
      subscriptionStatus: "free",
    }

    render(() => <NativeRevenueCatBillingCard embedded />)

    expect(
      screen.getByRole("button", { name: /Subscribe with Apple/i })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("link", { name: /Subscribe on web/i })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("link", { name: /Buy credits on web/i })
    ).toBeInTheDocument()
  })

  it("uses Apple purchase options for inactive Stripe customers outside the US storefront", () => {
    mocks.userQuery.data = {
      balance: 0,
      cancelAtPeriodEnd: false,
      planTier: 0,
      stripeCustomerID: "cus_test",
      subscriptionStatus: "canceled",
    }

    render(() => <NativeRevenueCatBillingCard embedded />)

    expect(
      screen.getByRole("button", { name: /Subscribe with Apple/i })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("link", { name: /Open web billing/i })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("link", { name: /Subscribe on web/i })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("link", { name: /Buy credits on web/i })
    ).not.toBeInTheDocument()
  })
})
