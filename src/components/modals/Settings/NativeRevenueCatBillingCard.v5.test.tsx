import { flush } from "solid-js"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { BillingPlans, BillingResources } from "@/api/billingResources"
import {
  loadRevenueCatPlans,
  resetRevenueCatPurchasesForTests,
} from "@/lib/revenueCatPurchases"
import NativeRevenueCatBillingCard from "./NativeRevenueCatBillingCard"

const mocks = vi.hoisted(() => ({
  isNative: true,
  platform: "ios",
  purchases: {
    configure: vi.fn(() => Promise.resolve()),
    getAppUserID: vi.fn(() => Promise.resolve({ appUserID: "user-1" })),
    getCustomerInfo: vi.fn(() =>
      Promise.resolve({
        customerInfo: {
          activeSubscriptions: [],
          allPurchasedProductIdentifiers: [],
          entitlements: { active: {}, all: {}, verification: "NOT_REQUESTED" },
          managementURL: null,
          nonSubscriptionTransactions: [],
          subscriptionsByProductIdentifier: {},
        },
      })
    ),
    getOfferings: vi.fn(),
    invalidateCustomerInfoCache: vi.fn(() => Promise.resolve()),
    isConfigured: vi.fn(() => Promise.resolve({ isConfigured: false })),
    purchasePackage: vi.fn(),
    setEmail: vi.fn(() => Promise.resolve()),
    setLogHandler: vi.fn(() => Promise.resolve()),
    setLogLevel: vi.fn(() => Promise.resolve()),
    syncPurchases: vi.fn(() => Promise.resolve()),
  },
  refreshRevenueCatSubscription: vi.fn(() => Promise.resolve({})),
  toast: {
    error: vi.fn(),
    info: vi.fn(),
    success: vi.fn(),
  },
  authUser: { email: "test@example.com", uid: "user-1" },
  plansQuery: {
    data: [] as unknown[],
    isError: false,
    isLoading: false,
    isPending: false,
    isSuccess: true,
  },
  customerInfoQuery: {
    data: {
      activeSubscriptions: [] as string[],
      entitlements: { active: {} as Record<string, unknown> },
      managementURL: null as string | null,
      subscriptionsByProductIdentifier: {},
    },
    isError: false,
    isLoading: false,
    isPending: false,
    isSuccess: true,
    refetch: vi.fn(),
  },
  creditPacksQuery: {
    data: { packs: [] },
    isError: false,
    isLoading: false,
    isPending: false,
    isSuccess: true,
  },
  creditProductsQuery: {
    data: [],
    isError: false,
    isLoading: false,
    isPending: false,
    isSuccess: true,
  },
  billingResourcesQuery: {
    data: undefined as BillingResources | undefined,
    isError: false,
    isLoading: false,
    isPending: false,
    isSuccess: true,
    refetch: vi.fn(),
  },
  resourceBillingPlansQuery: {
    data: undefined as BillingPlans | undefined,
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
    } as Record<string, unknown>,
    isError: false,
    isLoading: false,
    isPending: false,
    isSuccess: true,
    refetch: vi.fn(),
  },
}))

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    getPlatform: () => mocks.platform,
    isNativePlatform: () => mocks.isNative,
  },
  registerPlugin: () => ({
    getStoreEnvironment: vi.fn(() =>
      Promise.resolve({ environment: "production" })
    ),
    showManageSubscriptions: vi.fn(() => Promise.resolve()),
  }),
}))

vi.mock("@revenuecat/purchases-capacitor", () => ({
  LOG_LEVEL: { DEBUG: "DEBUG" },
  PACKAGE_TYPE: {
    ANNUAL: "ANNUAL",
    CUSTOM: "CUSTOM",
    MONTHLY: "MONTHLY",
  },
  PRODUCT_CATEGORY: {
    NON_SUBSCRIPTION: "NON_SUBSCRIPTION",
    SUBSCRIPTION: "SUBSCRIPTION",
  },
  Purchases: mocks.purchases,
}))

vi.mock("@tanstack/solid-query", () => ({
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
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => mocks.authUser }),
}))

vi.mock("@/hooks/useUser", () => ({
  useUser: () => mocks.userQuery,
}))

vi.mock("@/api/subscriptions", () => ({
  refreshRevenueCatSubscription: mocks.refreshRevenueCatSubscription,
}))

vi.mock("@/lib/toast", () => ({
  toast: mocks.toast,
}))

vi.mock("@/hooks/useAppStorefront", () => ({
  useAppStorefront: () => ({
    countryCode: () => null,
    isLoading: () => false,
    isUnavailable: () => true,
    isUSAppStorefront: () => false,
  }),
}))

function makeV5ResourceSnapshot(planKey: string): BillingResources {
  return {
    enabled: true,
    status: "active",
    creditUnitsPerUSD: 1_000_000_000,
    payerScope: "personal",
    payerId: "user-1",
    planVersion: "2026_10_actual_usage_v5",
    billingModel: "flexible_credits",
    purchaseType: planKey === "free" ? "free" : "subscription",
    planKey,
    planName: planKey === "solo" ? "Plus" : planKey === "pro" ? "Pro" : "Free",
    paidSeats: planKey === "pro" ? 4 : 1,
    periodStart: "2026-11-01T00:00:00Z",
    periodEnd: "2026-12-01T00:00:00Z",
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
      review: planKey !== "free",
      customDomains: planKey === "pro",
      remoteControl: planKey !== "free",
      manualModels: planKey === "pro",
      paidChatConnections: true,
    },
  }
}

function makeV5CatalogPlans(): BillingPlans {
  return {
    enabled: true,
    planVersion: "2026_10_actual_usage_v5",
    billingModel: "flexible_credits",
    creditUnitsPerUSD: 1_000_000_000,
    plans: [
      {
        planKey: "solo",
        planVersion: "2026_10_actual_usage_v5",
        billingModel: "flexible_credits",
        purchaseType: "subscription",
        includedSeats: 1,
        name: "Plus",
        monthlyAmountCents: 1900,
        minimumSeats: 1,
        traceRetentionDays: 30,
        resources: [
          {
            resource: "inference",
            quantityUnit: "credit_unit",
            included: 10_000_000_000,
            creditUnitsPerQuantity: 1,
            rateQuantity: 1,
          },
        ],
        capacities: [],
        features: {
          review: true,
          customDomains: false,
          remoteControl: true,
          manualModels: false,
          paidChatConnections: true,
        },
      },
      {
        planKey: "pro",
        planVersion: "2026_10_actual_usage_v5",
        billingModel: "flexible_credits",
        purchaseType: "subscription",
        includedSeats: 4,
        name: "Pro",
        monthlyAmountCents: 9700,
        minimumSeats: 4,
        traceRetentionDays: 90,
        resources: [
          {
            resource: "inference",
            quantityUnit: "credit_unit",
            included: 60_000_000_000,
            creditUnitsPerQuantity: 1,
            rateQuantity: 1,
          },
        ],
        capacities: [],
        features: {
          review: true,
          customDomains: true,
          remoteControl: true,
          manualModels: true,
          paidChatConnections: true,
        },
      },
    ],
  }
}

describe("DITTO-3133: explicit v5 RevenueCat mapping and legacy gating", () => {
  beforeEach(() => {
    vi.unstubAllEnvs()
    vi.clearAllMocks()
    vi.stubEnv("VITE_REVENUECAT_APPLE_API_KEY", "appl_test_key")
    vi.stubEnv("VITE_REVENUECAT_DEFAULT_OFFERING", "v5_default")
    vi.stubEnv(
      "VITE_REVENUECAT_V5_PRODUCT_PLAN_MAP",
      JSON.stringify({
        ditto_v5_plus_monthly: "solo",
        ditto_v5_pro_monthly: "pro",
      })
    )
    resetRevenueCatPurchasesForTests()
    mocks.billingResourcesQuery.data = makeV5ResourceSnapshot("free")
    mocks.resourceBillingPlansQuery.data = makeV5CatalogPlans()
    mocks.userQuery.data = {
      balance: 0,
      planTier: 0,
      subscriptionStatus: "free",
    }
    mocks.customerInfoQuery.data = {
      activeSubscriptions: [],
      entitlements: { active: {} },
      managementURL: null,
      subscriptionsByProductIdentifier: {},
    }
  })

  it("maps v5 Plus and Pro explicitly by product ID without price-rank tier numbers", async () => {
    mocks.purchases.getOfferings.mockResolvedValue({
      all: {
        v5_default: {
          identifier: "v5_default",
          availablePackages: [
            {
              identifier: "pro_monthly",
              packageType: "MONTHLY",
              offeringIdentifier: "v5_default",
              product: {
                currencyCode: "USD",
                description: "Pro monthly access",
                identifier: "ditto_v5_pro_monthly",
                introPrice: null,
                price: 99.99,
                priceString: "$99.99",
                subscriptionPeriod: "P1M",
                title: "Ditto Pro (Ditto)",
              },
            },
            {
              identifier: "plus_monthly",
              packageType: "MONTHLY",
              offeringIdentifier: "v5_default",
              product: {
                currencyCode: "USD",
                description: "Plus monthly access",
                identifier: "ditto_v5_plus_monthly",
                introPrice: null,
                price: 19.99,
                priceString: "$19.99",
                subscriptionPeriod: "P1M",
                title: "Ditto Plus (Ditto)",
              },
            },
          ],
        },
      },
      current: null,
    })

    const plans = await loadRevenueCatPlans("user-1")

    expect(plans).toHaveLength(2)
    expect(plans[0]).toMatchObject({
      productId: "ditto_v5_plus_monthly",
      catalog: "v5",
      planKey: "solo",
      tierNumber: 0,
    })
    expect(plans[1]).toMatchObject({
      productId: "ditto_v5_pro_monthly",
      catalog: "v5",
      planKey: "pro",
      tierNumber: 0,
    })
  })

  it("never labels v5 Plus/Pro via price-ranked Flex/Plus or legacy $5/$10/$20 credit grants", () => {
    mocks.plansQuery.data = [
      {
        billingPeriod: "monthly",
        catalog: "v5",
        planKey: "solo",
        description: "Plus monthly access",
        id: "v5_default:plus_monthly:ditto_v5_plus_monthly",
        packageIdentifier: "plus_monthly",
        packageType: "MONTHLY",
        periodText: "Monthly",
        price: 19.99,
        priceText: "$19.99",
        currencyCode: "USD",
        productId: "ditto_v5_plus_monthly",
        tierNumber: 0,
        title: "Ditto Plus",
      },
      {
        billingPeriod: "monthly",
        catalog: "v5",
        planKey: "pro",
        description: "Pro monthly access",
        id: "v5_default:pro_monthly:ditto_v5_pro_monthly",
        packageIdentifier: "pro_monthly",
        packageType: "MONTHLY",
        periodText: "Monthly",
        price: 99.99,
        priceText: "$99.99",
        currencyCode: "USD",
        productId: "ditto_v5_pro_monthly",
        tierNumber: 0,
        title: "Ditto Pro",
      },
    ]

    render(() => <NativeRevenueCatBillingCard embedded />)

    expect(screen.getByText("Plus")).toBeInTheDocument()
    expect(screen.getByText("Pro")).toBeInTheDocument()
    expect(screen.queryByText("Flex")).not.toBeInTheDocument()
    expect(screen.queryByText("Tier 1")).not.toBeInTheDocument()
    expect(screen.queryByText("Tier 2")).not.toBeInTheDocument()
    expect(screen.queryByText("5.000B credits")).not.toBeInTheDocument()
    expect(screen.getByText("10.000B credits")).toBeInTheDocument()
    expect(screen.getByText("60.000B credits")).toBeInTheDocument()
  })

  it("does not sell legacy Spark/Strong/Hero tiers to an account with a v5 contract", () => {
    mocks.billingResourcesQuery.data = makeV5ResourceSnapshot("free")
    mocks.plansQuery.data = [
      {
        billingPeriod: "monthly",
        catalog: "legacy",
        description: "Legacy Spark access",
        id: "default:$rc_monthly:ditto_spark_monthly",
        packageIdentifier: "$rc_monthly",
        packageType: "MONTHLY",
        periodText: "Monthly",
        price: 4.99,
        priceText: "$4.99",
        currencyCode: "USD",
        productId: "ditto_spark_monthly",
        tierNumber: 1,
        title: "Ditto Spark",
      },
    ]

    render(() => <NativeRevenueCatBillingCard embedded />)

    expect(screen.queryByText("Ditto Spark")).not.toBeInTheDocument()
    expect(screen.queryByText("Flex")).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: /Select a plan/i })
    ).toBeDisabled()
  })

  it("never mislabels legacy Spark/Strong/Hero as Flex/Plus/Pro for an existing legacy subscriber", () => {
    mocks.billingResourcesQuery.data = {
      ...makeV5ResourceSnapshot("legacy"),
      status: "legacy",
      planVersion: "legacy",
      planKey: "legacy",
      planName: "Legacy plan",
    }
    mocks.userQuery.data = {
      balance: 5_000_000_000,
      billingProvider: "revenuecat",
      planTier: 1,
      subscriptionStatus: "active",
    }
    mocks.plansQuery.data = [
      {
        billingPeriod: "monthly",
        catalog: "legacy",
        description: "Legacy Spark access",
        id: "default:spark:ditto_spark_monthly",
        packageIdentifier: "spark",
        packageType: "MONTHLY",
        periodText: "Monthly",
        price: 4.99,
        priceText: "$4.99",
        currencyCode: "USD",
        productId: "ditto_spark_monthly",
        tierNumber: 1,
        title: "Ditto Spark",
      },
      {
        billingPeriod: "monthly",
        catalog: "legacy",
        description: "Legacy Strong access",
        id: "default:strong:ditto_strong_monthly",
        packageIdentifier: "strong",
        packageType: "MONTHLY",
        periodText: "Monthly",
        price: 9.99,
        priceText: "$9.99",
        currencyCode: "USD",
        productId: "ditto_strong_monthly",
        tierNumber: 2,
        title: "Ditto Strong",
      },
      {
        billingPeriod: "monthly",
        catalog: "legacy",
        description: "Legacy Hero access",
        id: "default:hero:ditto_hero_monthly",
        packageIdentifier: "hero",
        packageType: "MONTHLY",
        periodText: "Monthly",
        price: 19.99,
        priceText: "$19.99",
        currencyCode: "USD",
        productId: "ditto_hero_monthly",
        tierNumber: 3,
        title: "Ditto Hero",
      },
    ]

    render(() => <NativeRevenueCatBillingCard embedded />)

    expect(screen.getAllByText(/Ditto Spark/i).length).toBeGreaterThan(0)
    expect(screen.getByText("Ditto Strong")).toBeInTheDocument()
    expect(screen.getByText("Ditto Hero")).toBeInTheDocument()
    expect(screen.queryByText("Flex")).not.toBeInTheDocument()
    expect(screen.queryByText("Plus")).not.toBeInTheDocument()
    expect(screen.queryByText("Pro")).not.toBeInTheDocument()
  })

  it("reconciles a v5 Plus purchase by planKey without waiting for legacy planTier or balance increases", async () => {
    const plusPackage = {
      identifier: "plus_monthly",
      packageType: "MONTHLY",
      offeringIdentifier: "v5_default",
      product: {
        currencyCode: "USD",
        description: "Plus monthly access",
        identifier: "ditto_v5_plus_monthly",
        introPrice: null,
        price: 19.99,
        priceString: "$19.99",
        subscriptionPeriod: "P1M",
        title: "Ditto Plus (Ditto)",
      },
    }
    mocks.purchases.getOfferings.mockResolvedValue({
      all: {
        v5_default: {
          identifier: "v5_default",
          availablePackages: [plusPackage],
        },
      },
      current: null,
    })
    mocks.purchases.purchasePackage.mockResolvedValue({
      productIdentifier: "ditto_v5_plus_monthly",
      customerInfo: {
        activeSubscriptions: ["ditto_v5_plus_monthly"],
        allPurchasedProductIdentifiers: ["ditto_v5_plus_monthly"],
        entitlements: {
          active: { v5_plus: { productIdentifier: "ditto_v5_plus_monthly" } },
          all: {},
          verification: "NOT_REQUESTED",
        },
        managementURL: null,
        nonSubscriptionTransactions: [],
        subscriptionsByProductIdentifier: {},
      },
    })
    mocks.refreshRevenueCatSubscription
      .mockResolvedValueOnce({ active: false, planTier: 0, balance: 0 })
      .mockResolvedValue({
        active: true,
        balance: 0,
        billingProvider: "revenuecat",
        planKey: "solo",
        planTier: 0,
        planVersion: "2026_10_actual_usage_v5",
        productId: "ditto_v5_plus_monthly",
        subscriptionStatus: "active",
      })
    mocks.userQuery.refetch.mockResolvedValue({
      data: {
        balance: 0,
        billingProvider: "revenuecat",
        planTier: 0,
        subscriptionStatus: "active",
      },
    })
    mocks.billingResourcesQuery.refetch.mockResolvedValue({
      data: makeV5ResourceSnapshot("solo"),
    })
    mocks.plansQuery.data = [
      {
        billingPeriod: "monthly",
        catalog: "v5",
        planKey: "solo",
        description: "Plus monthly access",
        id: "v5_default:plus_monthly:ditto_v5_plus_monthly",
        packageIdentifier: "plus_monthly",
        packageType: "MONTHLY",
        periodText: "Monthly",
        price: 19.99,
        priceText: "$19.99",
        currencyCode: "USD",
        productId: "ditto_v5_plus_monthly",
        tierNumber: 0,
        title: "Ditto Plus",
      },
    ]

    render(() => <NativeRevenueCatBillingCard embedded />)

    fireEvent.click(
      screen.getByRole("button", { name: /Subscribe with Apple/i })
    )
    flush()

    await waitFor(() =>
      expect(mocks.toast.success).toHaveBeenCalledWith("Subscription activated")
    )
    expect(mocks.billingResourcesQuery.refetch).toHaveBeenCalled()
  })
})
