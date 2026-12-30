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
  openInExternalBrowser: vi.fn(() => Promise.resolve()),
  storeEnvironment: "production" as "production" | "sandbox",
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

vi.mock("@capacitor/inappbrowser", () => ({
  InAppBrowser: {
    openInExternalBrowser: mocks.openInExternalBrowser,
  },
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

vi.mock("@/lib/billingEnvironment", async (original) => ({
  ...(await original<typeof import("@/lib/billingEnvironment")>()),
  getInitialBillingStoreEnvironment: () => mocks.storeEnvironment,
  loadBillingStoreEnvironment: () => Promise.resolve(mocks.storeEnvironment),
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
    mocks.isNative = true
    mocks.platform = "ios"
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
    mocks.storeEnvironment = "production"
    mocks.userQuery.isPending = false
    mocks.userQuery.isError = false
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
    expect(screen.getByText("Monthly usage included")).toBeInTheDocument()
    expect(screen.getByText("6× the monthly usage of Plus")).toBeInTheDocument()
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

  it("keeps native credit labels when userQuery is pending even if a v5 snapshot is active", () => {
    mocks.userQuery.isPending = true
    mocks.userQuery.data = undefined as unknown as Record<string, unknown>
    mocks.billingResourcesQuery.data = makeV5ResourceSnapshot("solo")

    render(() => <NativeRevenueCatBillingCard embedded />)

    expect(screen.getByText("Credits")).toBeInTheDocument()
    expect(screen.queryByText("Balance")).not.toBeInTheDocument()
  })

  it("keeps v5 and legacy purchase gates closed while controlling catalog or snapshot data is unknown", () => {
    // 1. Catalog query unresolved (pending/failed) + no v5 contract: hide v5 plans.
    mocks.resourceBillingPlansQuery.data = undefined
    mocks.billingResourcesQuery.data = undefined
    mocks.userQuery.data = {
      balance: 0,
      planTier: 1,
      subscriptionStatus: "active",
    }
    mocks.plansQuery.data = [
      {
        billingPeriod: "monthly",
        catalog: "v5",
        currencyCode: "USD",
        description: "Plus monthly access",
        id: "v5_default:plus:ditto_v5_plus_monthly",
        packageIdentifier: "plus",
        packageType: "MONTHLY",
        periodText: "Monthly",
        planKey: "solo",
        price: 19.99,
        priceText: "$19.99",
        productId: "ditto_v5_plus_monthly",
        tierNumber: 0,
        title: "Ditto Plus",
      },
      {
        billingPeriod: "monthly",
        catalog: "legacy",
        currencyCode: "USD",
        description: "Legacy spark",
        id: "default:spark:ditto_spark_monthly",
        packageIdentifier: "spark",
        packageType: "MONTHLY",
        periodText: "Monthly",
        price: 5.99,
        priceText: "$5.99",
        productId: "ditto_spark_monthly",
        tierNumber: 1,
        title: "Ditto Spark",
      },
    ]

    render(() => <NativeRevenueCatBillingCard embedded />)

    expect(screen.queryByText("$19.99")).not.toBeInTheDocument()
    expect(screen.queryByText("$5.99")).not.toBeInTheDocument()
  })

  it.each(["free", "payg"])(
    "names the %s plan Pay as you go, like the rest of the app",
    (planKey) => {
      mocks.billingResourcesQuery.data = makeV5ResourceSnapshot(planKey)
      mocks.userQuery.data = {
        balance: 0,
        planTier: 0,
        subscriptionStatus: "free",
      }
      render(() => <NativeRevenueCatBillingCard embedded />)
      expect(screen.getByText("Pay as you go")).toBeInTheDocument()
      expect(screen.queryByText("Free")).not.toBeInTheDocument()
    }
  )

  it("does not label unavailable v5 snapshots as Payment needed and normalizes differently-cased plan keys", () => {
    mocks.billingResourcesQuery.data = {
      ...makeV5ResourceSnapshot("solo"),
      status: "unavailable",
    }
    mocks.userQuery.data = {
      balance: 0,
      planTier: 0,
      subscriptionStatus: "free",
    }

    const { unmount } = render(() => <NativeRevenueCatBillingCard embedded />)
    expect(screen.queryByText(/Payment needed/i)).not.toBeInTheDocument()
    expect(screen.getByText("Free")).toBeInTheDocument()
    unmount()

    mocks.userQuery.data = {
      balance: 0,
      billingProvider: "revenuecat",
      planTier: 0,
      subscriptionStatus: "active",
    }
    mocks.billingResourcesQuery.data = {
      ...makeV5ResourceSnapshot("solo"),
      planKey: "Solo",
      planName: "Plus",
      status: "active",
    }
    render(() => <NativeRevenueCatBillingCard embedded />)
    expect(screen.getByText("Plus · Active")).toBeInTheDocument()
  })

  it.each(["ios", "android"])(
    "discloses weekly credits separately from the monthly price on %s",
    (platform) => {
      mocks.platform = platform
      const catalog = makeV5CatalogPlans()
      mocks.resourceBillingPlansQuery.data = {
        ...catalog,
        plans: catalog.plans.map((plan) =>
          plan.planKey === "solo"
            ? { ...plan, weeklyCreditUnits: 2500000000 }
            : plan
        ),
      }
      mocks.billingResourcesQuery.data = makeV5ResourceSnapshot("free")
      mocks.plansQuery.data = [
        {
          billingPeriod: "monthly",
          catalog: "v5",
          currencyCode: "USD",
          description: "Plus monthly access",
          id: "v5_default:plus:ditto_v5_plus_monthly",
          packageIdentifier: "plus",
          packageType: "MONTHLY",
          periodText: "Monthly",
          planKey: "solo",
          price: 19.99,
          priceText: "$19.99",
          productId: "ditto_v5_plus_monthly",
          tierNumber: 0,
          title: "Ditto Plus",
        },
      ]

      render(() => <NativeRevenueCatBillingCard embedded />)

      expect(screen.getByText("Included usage")).toBeInTheDocument()
      expect(screen.getByText("Weekly usage included")).toBeInTheDocument()
      expect(screen.getByText(/Resets Monday at 00:00 UTC/)).toBeInTheDocument()
      expect(screen.queryByText("10.000B credits")).not.toBeInTheDocument()
      expect(screen.getAllByText(/19[.]99/).length).toBeGreaterThan(0)
    }
  )

  it("keeps inference units out of subscription copy", () => {
    mocks.resourceBillingPlansQuery.data = {
      ...makeV5CatalogPlans(),
      plans: makeV5CatalogPlans().plans.map((plan) =>
        plan.planKey === "solo"
          ? {
              ...plan,
              resources: [
                {
                  creditUnitsPerQuantity: 10_000_000,
                  included: 1000,
                  quantityUnit: "usd_cent",
                  rateQuantity: 1,
                  resource: "inference",
                },
              ],
            }
          : plan
      ),
    }
    mocks.billingResourcesQuery.data = makeV5ResourceSnapshot("free")
    mocks.plansQuery.data = [
      {
        billingPeriod: "monthly",
        catalog: "v5",
        currencyCode: "USD",
        description: "Plus monthly access",
        id: "v5_default:plus:ditto_v5_plus_monthly",
        packageIdentifier: "plus",
        packageType: "MONTHLY",
        periodText: "Monthly",
        planKey: "solo",
        price: 19.99,
        priceText: "$19.99",
        productId: "ditto_v5_plus_monthly",
        tierNumber: 0,
        title: "Ditto Plus",
      },
    ]

    render(() => <NativeRevenueCatBillingCard embedded />)

    expect(screen.getByText("Monthly usage included")).toBeInTheDocument()
  })

  it("does not confirm a TestFlight purchase from a stale testPlanKey when testActive is false", async () => {
    vi.useFakeTimers()
    try {
      vi.stubEnv(
        "VITE_REVENUECAT_V5_ENTITLEMENT_PLAN_MAP",
        JSON.stringify({ v5_plus: "solo", v5_pro: "pro" })
      )
      mocks.storeEnvironment = "sandbox"
      mocks.billingResourcesQuery.data = makeV5ResourceSnapshot("free")
      mocks.userQuery.data = {
        balance: 0,
        planTier: 0,
        subscriptionStatus: "free",
        testSubscriptionStatus: "inactive",
      }
      mocks.purchases.getOfferings.mockResolvedValue({
        all: {
          v5_default: {
            availablePackages: [
              {
                identifier: "plus_monthly",
                offeringIdentifier: "v5_default",
                packageType: "MONTHLY",
                product: {
                  currencyCode: "USD",
                  description: "Plus monthly access",
                  identifier: "ditto_v5_plus_monthly",
                  introPrice: null,
                  price: 19.99,
                  priceString: "$19.99",
                  subscriptionPeriod: "P1M",
                  title: "Ditto Plus",
                },
              },
            ],
            identifier: "v5_default",
          },
        },
        current: null,
      })
      mocks.purchases.purchasePackage.mockResolvedValue({
        customerInfo: {
          activeSubscriptions: ["ditto_v5_plus_monthly"],
          allPurchasedProductIdentifiers: ["ditto_v5_plus_monthly"],
          entitlements: {
            active: {
              v5_plus: { productIdentifier: "ditto_v5_plus_monthly" },
            },
            all: {},
            verification: "NOT_REQUESTED",
          },
          managementURL: null,
          nonSubscriptionTransactions: [],
          subscriptionsByProductIdentifier: {},
        },
        productIdentifier: "ditto_v5_plus_monthly",
      })
      // Refresh explicitly says testActive: false despite stale testPlanKey,
      // stale testSubscriptionStatus, and stale testPlanTier.
      mocks.refreshRevenueCatSubscription.mockResolvedValue({
        active: false,
        planTier: 0,
        testActive: false,
        testPlanKey: "solo",
        testPlanTier: 1,
        testSubscriptionStatus: "active",
      })
      mocks.userQuery.refetch.mockResolvedValue({ data: mocks.userQuery.data })
      mocks.billingResourcesQuery.refetch.mockResolvedValue({
        data: mocks.billingResourcesQuery.data,
      })
      mocks.plansQuery.data = [
        {
          billingPeriod: "monthly",
          catalog: "v5",
          currencyCode: "USD",
          description: "Plus monthly access",
          id: "v5_default:plus_monthly:ditto_v5_plus_monthly",
          packageIdentifier: "plus_monthly",
          packageType: "MONTHLY",
          periodText: "Monthly",
          planKey: "solo",
          price: 19.99,
          priceText: "$19.99",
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
      await vi.runAllTimersAsync()

      expect(mocks.toast.success).not.toHaveBeenCalled()
      expect(mocks.toast.info).toHaveBeenCalledWith(
        "Purchase received. We are still confirming your account."
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it("renders Google Play Billing copy, reconciles Play base-plan purchase, and opens Google Play Subscriptions on Android", async () => {
    mocks.platform = "android"
    vi.stubEnv("VITE_REVENUECAT_GOOGLE_API_KEY", "goog_test_key")
    resetRevenueCatPurchasesForTests()

    const playPlusPackage = {
      identifier: "plus_monthly",
      offeringIdentifier: "v5_default",
      packageType: "MONTHLY",
      product: {
        currencyCode: "USD",
        description: "Plus monthly access",
        identifier: "ditto_v5_plus_monthly:monthly",
        introPrice: null,
        price: 19.0,
        priceString: "$19.00",
        subscriptionPeriod: "P1M",
        title: "Ditto Plus (Ditto)",
      },
    }
    mocks.purchases.getOfferings.mockResolvedValue({
      all: {
        v5_default: {
          identifier: "v5_default",
          availablePackages: [playPlusPackage],
        },
      },
      current: null,
    })
    mocks.purchases.purchasePackage.mockResolvedValue({
      productIdentifier: "ditto_v5_plus_monthly:monthly",
      customerInfo: {
        activeSubscriptions: ["ditto_v5_plus_monthly:monthly"],
        allPurchasedProductIdentifiers: ["ditto_v5_plus_monthly:monthly"],
        entitlements: {
          active: {
            v5_plus: { productIdentifier: "ditto_v5_plus_monthly:monthly" },
          },
          all: {},
          verification: "NOT_REQUESTED",
        },
        managementURL:
          "https://play.google.com/store/account/subscriptions?sku=ditto_v5_plus_monthly&package=ai.omniaura.ditto",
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
        productId: "ditto_v5_plus_monthly:monthly",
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
        currencyCode: "USD",
        description: "Plus monthly access",
        id: "v5_default:plus_monthly:ditto_v5_plus_monthly:monthly",
        packageIdentifier: "plus_monthly",
        packageType: "MONTHLY",
        periodText: "Monthly",
        planKey: "solo",
        price: 19.0,
        priceText: "$19.00",
        productId: "ditto_v5_plus_monthly:monthly",
        tierNumber: 0,
        title: "Ditto Plus",
      },
    ]

    const { unmount } = render(() => <NativeRevenueCatBillingCard embedded />)

    expect(
      screen.getByText(/Subscribe with your Google Play account/i)
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        /Google Play handles payment, plan changes, and cancellation/i
      )
    ).toBeInTheDocument()
    expect(screen.queryByText(/Apple's standard/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/Subscribe with Apple/i)).not.toBeInTheDocument()

    fireEvent.click(
      screen.getByRole("button", { name: /Subscribe with Google Play/i })
    )
    flush()

    await waitFor(() =>
      expect(mocks.toast.success).toHaveBeenCalledWith("Subscription activated")
    )
    unmount()

    // Now render an active Android Play subscriber and open Google Play Subscriptions.
    mocks.userQuery.data = {
      balance: 0,
      billingProvider: "revenuecat",
      planTier: 0,
      subscriptionStatus: "active",
    }
    mocks.billingResourcesQuery.data = makeV5ResourceSnapshot("solo")
    mocks.customerInfoQuery.data = {
      activeSubscriptions: ["ditto_v5_plus_monthly:monthly"],
      entitlements: {
        active: {
          v5_plus: { productIdentifier: "ditto_v5_plus_monthly:monthly" },
        },
      },
      managementURL:
        "https://play.google.com/store/account/subscriptions?sku=ditto_v5_plus_monthly&package=ai.omniaura.ditto",
      subscriptionsByProductIdentifier: {},
    }

    render(() => <NativeRevenueCatBillingCard embedded />)

    fireEvent.click(
      screen.getByRole("button", { name: /Cancel subscription/i })
    )
    flush()
    expect(
      screen.getByText(/Google Play Subscriptions will open next/i)
    ).toBeInTheDocument()
    fireEvent.click(
      screen.getByRole("button", { name: /Continue to Google Play/i })
    )
    flush()

    await waitFor(() =>
      expect(mocks.openInExternalBrowser).toHaveBeenCalledWith({
        url: "https://play.google.com/store/account/subscriptions?sku=ditto_v5_plus_monthly&package=ai.omniaura.ditto",
      })
    )
  })

  it("refuses to replace an ambiguous active Google Play subscription when multiple unrelated Play subscriptions are active", async () => {
    mocks.platform = "android"
    vi.stubEnv("VITE_REVENUECAT_GOOGLE_API_KEY", "goog_test_key")
    resetRevenueCatPurchasesForTests()

    mocks.userQuery.data = {
      balance: 0,
      billingProvider: "revenuecat",
      planTier: 0,
      subscriptionStatus: "active",
    }
    mocks.billingResourcesQuery.data = makeV5ResourceSnapshot("free")
    mocks.customerInfoQuery.data = {
      activeSubscriptions: ["legacy_play_sub_a", "legacy_play_sub_b"],
      entitlements: { active: {} },
      managementURL: null,
      subscriptionsByProductIdentifier: {},
    }
    mocks.plansQuery.data = [
      {
        billingPeriod: "monthly",
        catalog: "v5",
        currencyCode: "USD",
        description: "Pro monthly access",
        id: "v5_default:pro_monthly:ditto_v5_pro_monthly:monthly",
        packageIdentifier: "pro_monthly",
        packageType: "MONTHLY",
        periodText: "Monthly",
        planKey: "pro",
        price: 97.0,
        priceText: "$97.00",
        productId: "ditto_v5_pro_monthly:monthly",
        tierNumber: 0,
        title: "Ditto Pro",
      },
    ]

    render(() => <NativeRevenueCatBillingCard embedded />)

    fireEvent.click(screen.getByRole("button", { name: /Switch plan/i }))
    flush()

    await waitFor(() =>
      expect(mocks.toast.error).toHaveBeenCalledWith(
        "Multiple Google Play subscriptions are active on this account. Manage plan changes directly in Google Play Subscriptions."
      )
    )
    expect(mocks.purchases.purchasePackage).not.toHaveBeenCalled()
  })

  it("uses the sole active Google Play subscription as oldProductIdentifier even when it differs from currentPlan", async () => {
    mocks.platform = "android"
    vi.stubEnv("VITE_REVENUECAT_GOOGLE_API_KEY", "goog_test_key")
    resetRevenueCatPurchasesForTests()

    const playProPackage = {
      identifier: "pro_monthly",
      offeringIdentifier: "v5_default",
      packageType: "MONTHLY",
      product: {
        currencyCode: "USD",
        description: "Pro monthly access",
        identifier: "ditto_v5_pro_monthly:monthly",
        introPrice: null,
        price: 97.0,
        priceString: "$97.00",
        subscriptionPeriod: "P1M",
        title: "Ditto Pro (Ditto)",
      },
    }
    mocks.purchases.getOfferings.mockResolvedValue({
      all: {
        v5_default: {
          identifier: "v5_default",
          availablePackages: [playProPackage],
        },
      },
      current: null,
    })
    mocks.purchases.purchasePackage.mockResolvedValue({
      productIdentifier: "ditto_v5_pro_monthly:monthly",
      customerInfo: {
        activeSubscriptions: ["ditto_v5_pro_monthly:monthly"],
        allPurchasedProductIdentifiers: ["ditto_v5_pro_monthly:monthly"],
        entitlements: {
          active: {
            v5_pro: { productIdentifier: "ditto_v5_pro_monthly:monthly" },
          },
          all: {},
          verification: "NOT_REQUESTED",
        },
        managementURL: null,
        nonSubscriptionTransactions: [],
        subscriptionsByProductIdentifier: {},
      },
    })
    mocks.refreshRevenueCatSubscription.mockResolvedValue({
      active: true,
      balance: 0,
      billingProvider: "revenuecat",
      planKey: "pro",
      planTier: 0,
      planVersion: "2026_10_actual_usage_v5",
      productId: "ditto_v5_pro_monthly:monthly",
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
      data: makeV5ResourceSnapshot("pro"),
    })
    mocks.userQuery.data = {
      balance: 0,
      billingProvider: "revenuecat",
      planTier: 0,
      subscriptionStatus: "active",
    }
    mocks.billingResourcesQuery.data = makeV5ResourceSnapshot("solo")
    mocks.customerInfoQuery.data = {
      activeSubscriptions: ["ditto_v5_plus_legacy:monthly"],
      entitlements: { active: {} },
      managementURL: null,
      subscriptionsByProductIdentifier: {},
    }
    mocks.plansQuery.data = [
      {
        billingPeriod: "monthly",
        catalog: "v5",
        currencyCode: "USD",
        description: "Plus monthly access",
        id: "v5_default:plus_monthly:ditto_v5_plus_monthly:monthly",
        packageIdentifier: "plus_monthly",
        packageType: "MONTHLY",
        periodText: "Monthly",
        planKey: "solo",
        price: 19.0,
        priceText: "$19.00",
        productId: "ditto_v5_plus_monthly:monthly",
        tierNumber: 0,
        title: "Ditto Plus",
      },
      {
        billingPeriod: "monthly",
        catalog: "v5",
        currencyCode: "USD",
        description: "Pro monthly access",
        id: "v5_default:pro_monthly:ditto_v5_pro_monthly:monthly",
        packageIdentifier: "pro_monthly",
        packageType: "MONTHLY",
        periodText: "Monthly",
        planKey: "pro",
        price: 97.0,
        priceText: "$97.00",
        productId: "ditto_v5_pro_monthly:monthly",
        tierNumber: 0,
        title: "Ditto Pro",
      },
    ]

    render(() => <NativeRevenueCatBillingCard embedded />)

    fireEvent.click(screen.getByRole("button", { name: /Pro/i }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: /Upgrade plan/i }))
    flush()

    await waitFor(() =>
      expect(mocks.purchases.purchasePackage).toHaveBeenCalledWith({
        aPackage: playProPackage,
        storeProductChangeInfo: {
          oldProductIdentifier: "ditto_v5_plus_legacy",
          replacementMode: "CHARGE_PRORATED_PRICE",
        },
      })
    )
  })

  it("ignores sandbox test-plan state on Android so a license tester's plan change replaces the active Play subscription", async () => {
    mocks.platform = "android"
    vi.stubEnv("VITE_REVENUECAT_GOOGLE_API_KEY", "goog_test_key")
    resetRevenueCatPurchasesForTests()

    const playProPackage = {
      identifier: "pro_monthly",
      offeringIdentifier: "v5_default",
      packageType: "MONTHLY",
      product: {
        currencyCode: "USD",
        description: "Pro monthly access",
        identifier: "ditto_v5_pro_monthly:monthly",
        introPrice: null,
        price: 97.0,
        priceString: "$97.00",
        subscriptionPeriod: "P1M",
        title: "Ditto Pro (Ditto)",
      },
    }
    mocks.purchases.getOfferings.mockResolvedValue({
      all: {
        v5_default: {
          identifier: "v5_default",
          availablePackages: [playProPackage],
        },
      },
      current: null,
    })
    mocks.purchases.purchasePackage.mockResolvedValue({
      productIdentifier: "ditto_v5_pro_monthly:monthly",
      customerInfo: {
        activeSubscriptions: ["ditto_v5_pro_monthly:monthly"],
        allPurchasedProductIdentifiers: ["ditto_v5_pro_monthly:monthly"],
        entitlements: {
          active: {
            v5_pro: { productIdentifier: "ditto_v5_pro_monthly:monthly" },
          },
          all: {},
          verification: "NOT_REQUESTED",
        },
        managementURL: null,
        nonSubscriptionTransactions: [],
        subscriptionsByProductIdentifier: {},
      },
    })
    mocks.refreshRevenueCatSubscription.mockResolvedValue({
      active: false,
      balance: 0,
      testActive: true,
      testPlanKey: "pro",
      testPlanVersion: "2026_10_actual_usage_v5",
      testProductId: "ditto_v5_pro_monthly:monthly",
      testSubscriptionStatus: "active",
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
      data: makeV5ResourceSnapshot("pro"),
    })
    mocks.userQuery.data = {
      balance: 0,
      cancelAtPeriodEnd: true,
      planTier: 0,
      subscriptionStatus: "free",
    }
    mocks.customerInfoQuery.data = {
      activeSubscriptions: ["ditto_v5_plus_legacy:monthly"],
      entitlements: { active: {} },
      managementURL: null,
      subscriptionsByProductIdentifier: {},
    }
    mocks.plansQuery.data = [
      {
        billingPeriod: "monthly",
        catalog: "v5",
        currencyCode: "USD",
        description: "Plus monthly access",
        id: "v5_default:plus_monthly:ditto_v5_plus_monthly:monthly",
        packageIdentifier: "plus_monthly",
        packageType: "MONTHLY",
        periodText: "Monthly",
        planKey: "solo",
        price: 19.0,
        priceText: "$19.00",
        productId: "ditto_v5_plus_monthly:monthly",
        tierNumber: 0,
        title: "Ditto Plus",
      },
      {
        billingPeriod: "monthly",
        catalog: "v5",
        currencyCode: "USD",
        description: "Pro monthly access",
        id: "v5_default:pro_monthly:ditto_v5_pro_monthly:monthly",
        packageIdentifier: "pro_monthly",
        packageType: "MONTHLY",
        periodText: "Monthly",
        planKey: "pro",
        price: 97.0,
        priceText: "$97.00",
        productId: "ditto_v5_pro_monthly:monthly",
        tierNumber: 0,
        title: "Ditto Pro",
      },
    ]

    render(() => <NativeRevenueCatBillingCard embedded />)

    const choosePro = () => {
      fireEvent.click(screen.getByRole("button", { name: /Pro/i }))
      flush()
      fireEvent.click(
        screen.getByRole("button", {
          name: /Upgrade plan|Switch plan|Resume subscription|Subscribe|Change plan/i,
        })
      )
      flush()
    }
    const expectedReplacement = {
      aPackage: playProPackage,
      storeProductChangeInfo: {
        oldProductIdentifier: "ditto_v5_plus_legacy",
        replacementMode: "CHARGE_PRORATED_PRICE",
      },
    }

    // The first attempt's preflight refresh stores the sandbox test plan
    // (license-tester purchases are sandbox), then the tester cancels the Play
    // sheet. The retry in the same session must still replace the active Play
    // subscription instead of treating the test plan as current and
    // "resuming" it.
    mocks.purchases.purchasePackage.mockRejectedValueOnce({
      code: "1",
      userCancelled: true,
    })
    choosePro()
    await waitFor(() =>
      expect(mocks.purchases.purchasePackage).toHaveBeenCalledTimes(1)
    )
    await waitFor(() =>
      expect(
        screen.getByRole("button", {
          name: /Upgrade plan|Switch plan|Resume subscription|Subscribe|Change plan/i,
        })
      ).toBeEnabled()
    )
    choosePro()
    await waitFor(() =>
      expect(mocks.purchases.purchasePackage).toHaveBeenCalledTimes(2)
    )
    expect(mocks.purchases.purchasePackage).toHaveBeenNthCalledWith(
      2,
      expectedReplacement
    )
  })

  it("omits oldProductIdentifier on Android when RevenueCat has no active Play subscription even if backend currentPlan is populated", async () => {
    mocks.platform = "android"
    vi.stubEnv("VITE_REVENUECAT_GOOGLE_API_KEY", "goog_test_key")
    resetRevenueCatPurchasesForTests()

    const playProPackage = {
      identifier: "pro_monthly",
      offeringIdentifier: "v5_default",
      packageType: "MONTHLY",
      product: {
        currencyCode: "USD",
        description: "Pro monthly access",
        identifier: "ditto_v5_pro_monthly:monthly",
        introPrice: null,
        price: 97.0,
        priceString: "$97.00",
        subscriptionPeriod: "P1M",
        title: "Ditto Pro (Ditto)",
      },
    }
    mocks.purchases.getOfferings.mockResolvedValue({
      all: {
        v5_default: {
          identifier: "v5_default",
          availablePackages: [playProPackage],
        },
      },
      current: null,
    })
    mocks.purchases.purchasePackage.mockResolvedValue({
      productIdentifier: "ditto_v5_pro_monthly:monthly",
      customerInfo: {
        activeSubscriptions: ["ditto_v5_pro_monthly:monthly"],
        allPurchasedProductIdentifiers: ["ditto_v5_pro_monthly:monthly"],
        entitlements: {
          active: {
            v5_pro: { productIdentifier: "ditto_v5_pro_monthly:monthly" },
          },
          all: {},
          verification: "NOT_REQUESTED",
        },
        managementURL: null,
        nonSubscriptionTransactions: [],
        subscriptionsByProductIdentifier: {},
      },
    })
    mocks.refreshRevenueCatSubscription.mockResolvedValue({
      active: true,
      balance: 0,
      billingProvider: "revenuecat",
      planKey: "pro",
      planTier: 0,
      planVersion: "2026_10_actual_usage_v5",
      productId: "ditto_v5_pro_monthly:monthly",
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
      data: makeV5ResourceSnapshot("pro"),
    })
    mocks.userQuery.data = {
      balance: 0,
      billingProvider: "revenuecat",
      planTier: 0,
      subscriptionStatus: "active",
    }
    // Backend reports an existing v5 plan ("solo") while RevenueCat has no active Play subscription.
    mocks.billingResourcesQuery.data = makeV5ResourceSnapshot("solo")
    mocks.customerInfoQuery.data = {
      activeSubscriptions: [],
      entitlements: { active: {} },
      managementURL: null,
      subscriptionsByProductIdentifier: {},
    }
    mocks.plansQuery.data = [
      {
        billingPeriod: "monthly",
        catalog: "v5",
        currencyCode: "USD",
        description: "Plus monthly access",
        id: "v5_default:plus_monthly:ditto_v5_plus_monthly:monthly",
        packageIdentifier: "plus_monthly",
        packageType: "MONTHLY",
        periodText: "Monthly",
        planKey: "solo",
        price: 19.0,
        priceText: "$19.00",
        productId: "ditto_v5_plus_monthly:monthly",
        tierNumber: 0,
        title: "Ditto Plus",
      },
      {
        billingPeriod: "monthly",
        catalog: "v5",
        currencyCode: "USD",
        description: "Pro monthly access",
        id: "v5_default:pro_monthly:ditto_v5_pro_monthly:monthly",
        packageIdentifier: "pro_monthly",
        packageType: "MONTHLY",
        periodText: "Monthly",
        planKey: "pro",
        price: 97.0,
        priceText: "$97.00",
        productId: "ditto_v5_pro_monthly:monthly",
        tierNumber: 0,
        title: "Ditto Pro",
      },
    ]

    render(() => <NativeRevenueCatBillingCard embedded />)

    fireEvent.click(screen.getByRole("button", { name: /Pro/i }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: /Upgrade plan/i }))
    flush()

    await waitFor(() =>
      expect(mocks.purchases.purchasePackage).toHaveBeenCalledWith({
        aPackage: playProPackage,
      })
    )
  })

  it("omits oldProductIdentifier on Android when resuming an ending Play subscription for the same plan", async () => {
    mocks.platform = "android"
    vi.stubEnv("VITE_REVENUECAT_GOOGLE_API_KEY", "goog_test_key")
    resetRevenueCatPurchasesForTests()

    const playPlusPackage = {
      identifier: "plus_monthly",
      offeringIdentifier: "v5_default",
      packageType: "MONTHLY",
      product: {
        currencyCode: "USD",
        description: "Plus monthly access",
        identifier: "ditto_v5_plus_monthly:monthly",
        introPrice: null,
        price: 19.0,
        priceString: "$19.00",
        subscriptionPeriod: "P1M",
        title: "Ditto Plus (Ditto)",
      },
    }
    mocks.purchases.getOfferings.mockResolvedValue({
      all: {
        v5_default: {
          identifier: "v5_default",
          availablePackages: [playPlusPackage],
        },
      },
      current: null,
    })
    mocks.purchases.purchasePackage.mockResolvedValue({
      productIdentifier: "ditto_v5_plus_monthly:monthly",
      customerInfo: {
        activeSubscriptions: ["ditto_v5_plus_monthly:monthly"],
        allPurchasedProductIdentifiers: ["ditto_v5_plus_monthly:monthly"],
        entitlements: {
          active: {
            v5_plus: { productIdentifier: "ditto_v5_plus_monthly:monthly" },
          },
          all: {},
          verification: "NOT_REQUESTED",
        },
        managementURL: null,
        nonSubscriptionTransactions: [],
        subscriptionsByProductIdentifier: {
          "ditto_v5_plus_monthly:monthly": { willRenew: true },
        },
      },
    })
    mocks.refreshRevenueCatSubscription.mockResolvedValue({
      active: true,
      balance: 0,
      billingProvider: "revenuecat",
      cancelAtPeriodEnd: false,
      planKey: "solo",
      planTier: 0,
      planVersion: "2026_10_actual_usage_v5",
      productId: "ditto_v5_plus_monthly:monthly",
      subscriptionStatus: "active",
    })
    mocks.userQuery.refetch.mockResolvedValue({
      data: {
        balance: 0,
        billingProvider: "revenuecat",
        cancelAtPeriodEnd: false,
        planTier: 0,
        subscriptionStatus: "active",
      },
    })
    mocks.billingResourcesQuery.refetch.mockResolvedValue({
      data: makeV5ResourceSnapshot("solo"),
    })
    mocks.userQuery.data = {
      balance: 0,
      billingProvider: "revenuecat",
      cancelAtPeriodEnd: true,
      planTier: 0,
      subscriptionStatus: "active",
    }
    mocks.billingResourcesQuery.data = makeV5ResourceSnapshot("solo")
    // Active subscription reported as bare product ID while target package carries `:monthly`.
    mocks.customerInfoQuery.data = {
      activeSubscriptions: ["ditto_v5_plus_monthly"],
      entitlements: {
        active: {
          v5_plus: { productIdentifier: "ditto_v5_plus_monthly" },
        },
      },
      managementURL: null,
      subscriptionsByProductIdentifier: {
        ditto_v5_plus_monthly: { willRenew: false },
      },
    }
    mocks.plansQuery.data = [
      {
        billingPeriod: "monthly",
        catalog: "v5",
        currencyCode: "USD",
        description: "Plus monthly access",
        id: "v5_default:plus_monthly:ditto_v5_plus_monthly:monthly",
        packageIdentifier: "plus_monthly",
        packageType: "MONTHLY",
        periodText: "Monthly",
        planKey: "solo",
        price: 19.0,
        priceText: "$19.00",
        productId: "ditto_v5_plus_monthly:monthly",
        tierNumber: 0,
        title: "Ditto Plus",
      },
    ]

    render(() => <NativeRevenueCatBillingCard embedded />)

    fireEvent.click(
      screen.getByRole("button", { name: /Resume subscription/i })
    )
    flush()

    await waitFor(() =>
      expect(mocks.purchases.purchasePackage).toHaveBeenCalledWith({
        aPackage: playPlusPackage,
      })
    )
  })

  it("shows pending confirmation toast instead of a legacy pro entitlement error when a v5 product is active without VITE_REVENUECAT_V5_ENTITLEMENT_PLAN_MAP", async () => {
    vi.useFakeTimers()
    try {
      vi.stubEnv("VITE_REVENUECAT_V5_ENTITLEMENT_PLAN_MAP", "")
      mocks.billingResourcesQuery.data = makeV5ResourceSnapshot("free")
      mocks.purchases.getOfferings.mockResolvedValue({
        all: {
          v5_default: {
            identifier: "v5_default",
            availablePackages: [
              {
                identifier: "plus_monthly",
                offeringIdentifier: "v5_default",
                packageType: "MONTHLY",
                product: {
                  currencyCode: "USD",
                  description: "Plus monthly access",
                  identifier: "ditto_v5_plus_monthly",
                  introPrice: null,
                  price: 19.99,
                  priceString: "$19.99",
                  subscriptionPeriod: "P1M",
                  title: "Ditto Plus",
                },
              },
            ],
          },
        },
        current: null,
      })
      mocks.purchases.purchasePackage.mockResolvedValue({
        customerInfo: {
          activeSubscriptions: ["ditto_v5_plus_monthly"],
          allPurchasedProductIdentifiers: ["ditto_v5_plus_monthly"],
          entitlements: {
            active: {
              v5_plus: { productIdentifier: "ditto_v5_plus_monthly" },
            },
            all: {},
            verification: "NOT_REQUESTED",
          },
          managementURL: null,
          nonSubscriptionTransactions: [],
          subscriptionsByProductIdentifier: {},
        },
        productIdentifier: "ditto_v5_plus_monthly",
      })
      mocks.refreshRevenueCatSubscription.mockResolvedValue({
        active: false,
        planTier: 0,
      })
      mocks.userQuery.refetch.mockResolvedValue({ data: mocks.userQuery.data })
      mocks.billingResourcesQuery.refetch.mockResolvedValue({
        data: mocks.billingResourcesQuery.data,
      })
      mocks.plansQuery.data = [
        {
          billingPeriod: "monthly",
          catalog: "v5",
          currencyCode: "USD",
          description: "Plus monthly access",
          id: "v5_default:plus_monthly:ditto_v5_plus_monthly",
          packageIdentifier: "plus_monthly",
          packageType: "MONTHLY",
          periodText: "Monthly",
          planKey: "solo",
          price: 19.99,
          priceText: "$19.99",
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
      await vi.runAllTimersAsync()

      expect(mocks.toast.error).not.toHaveBeenCalled()
      expect(mocks.toast.info).toHaveBeenCalledWith(
        "Purchase received. We are still confirming your account."
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it("refetches personal resource billing when preflight restores an existing v5 subscription", async () => {
    mocks.billingResourcesQuery.data = makeV5ResourceSnapshot("free")
    mocks.refreshRevenueCatSubscription.mockResolvedValue({
      active: true,
      balance: 0,
      billingProvider: "revenuecat",
      planKey: "pro",
      planTier: 0,
      planVersion: "2026_10_actual_usage_v5",
      productId: "ditto_v5_pro_monthly",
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
      data: makeV5ResourceSnapshot("pro"),
    })
    mocks.plansQuery.data = [
      {
        billingPeriod: "monthly",
        catalog: "v5",
        currencyCode: "USD",
        description: "Plus monthly access",
        id: "v5_default:plus_monthly:ditto_v5_plus_monthly",
        packageIdentifier: "plus_monthly",
        packageType: "MONTHLY",
        periodText: "Monthly",
        planKey: "solo",
        price: 19.99,
        priceText: "$19.99",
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
      expect(mocks.toast.success).toHaveBeenCalledWith(
        "Existing Apple subscription restored"
      )
    )
    expect(mocks.purchases.purchasePackage).not.toHaveBeenCalled()
    expect(mocks.billingResourcesQuery.refetch).toHaveBeenCalled()
  })

  it("treats a trialing Stripe subscription as active web billing without enabling RevenueCat checkout", () => {
    mocks.userQuery.data = {
      balance: 10_000_000_000,
      billingProvider: "stripe",
      planTier: 0,
      stripeCustomerID: "cus_trialing_1",
      subscriptionStatus: "trialing",
    }
    mocks.billingResourcesQuery.data = {
      ...makeV5ResourceSnapshot("legacy"),
      status: "legacy",
      planVersion: "legacy",
      planKey: "legacy",
      planName: "Legacy plan",
    }
    mocks.plansQuery.data = [
      {
        billingPeriod: "monthly",
        catalog: "v5",
        currencyCode: "USD",
        description: "Plus monthly access",
        id: "v5_default:plus_monthly:ditto_v5_plus_monthly",
        packageIdentifier: "plus_monthly",
        packageType: "MONTHLY",
        periodText: "Monthly",
        planKey: "solo",
        price: 19.99,
        priceText: "$19.99",
        productId: "ditto_v5_plus_monthly",
        tierNumber: 0,
        title: "Ditto Plus",
      },
    ]

    render(() => <NativeRevenueCatBillingCard embedded />)

    expect(screen.getByText("Balance")).toBeInTheDocument()
    expect(screen.queryByText("Credits")).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /Subscribe with Apple/i })
    ).not.toBeInTheDocument()
  })

  it("preserves restored TestFlight v5 plan details when preflight refresh omits testActive", async () => {
    mocks.storeEnvironment = "sandbox"
    mocks.billingResourcesQuery.data = makeV5ResourceSnapshot("free")
    mocks.refreshRevenueCatSubscription.mockResolvedValue({
      active: false,
      planTier: 0,
      testSubscriptionStatus: "active",
      testPlanTier: 0,
      testPlanKey: "pro",
      testPlanVersion: "2026_10_actual_usage_v5",
      testProductId: "ditto_v5_pro_monthly",
    })
    mocks.userQuery.refetch.mockResolvedValue({
      data: {
        balance: 0,
        billingProvider: "revenuecat",
        planTier: 0,
        testSubscriptionStatus: "active",
        testPlanTier: 0,
        testProductId: "ditto_v5_pro_monthly",
      },
    })
    mocks.billingResourcesQuery.refetch.mockResolvedValue({
      data: makeV5ResourceSnapshot("free"),
    })
    mocks.plansQuery.data = [
      {
        billingPeriod: "monthly",
        catalog: "v5",
        currencyCode: "USD",
        description: "Plus monthly access",
        id: "v5_default:plus_monthly:ditto_v5_plus_monthly",
        packageIdentifier: "plus_monthly",
        packageType: "MONTHLY",
        periodText: "Monthly",
        planKey: "solo",
        price: 19.99,
        priceText: "$19.99",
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
      expect(mocks.toast.success).toHaveBeenCalledWith(
        "Existing Apple subscription restored"
      )
    )
    expect(mocks.purchases.purchasePackage).not.toHaveBeenCalled()
    expect(screen.getAllByText(/Pro/i).length).toBeGreaterThan(0)
  })

  it("ignores stale TestFlight fields with omitted testActive in production billing environment", async () => {
    mocks.storeEnvironment = "production"
    mocks.billingResourcesQuery.data = makeV5ResourceSnapshot("free")
    mocks.refreshRevenueCatSubscription.mockResolvedValue({
      active: false,
      planTier: 0,
      testSubscriptionStatus: "active",
      testPlanTier: 0,
      testPlanKey: "pro",
      testPlanVersion: "2026_10_actual_usage_v5",
      testProductId: "ditto_v5_pro_monthly",
    })
    mocks.purchases.purchasePackage.mockRejectedValue({
      code: "1",
      userCancelled: true,
    })
    mocks.plansQuery.data = [
      {
        billingPeriod: "monthly",
        catalog: "v5",
        currencyCode: "USD",
        description: "Plus monthly access",
        id: "v5_default:plus_monthly:ditto_v5_plus_monthly",
        packageIdentifier: "plus_monthly",
        packageType: "MONTHLY",
        periodText: "Monthly",
        planKey: "solo",
        price: 19.99,
        priceText: "$19.99",
        productId: "ditto_v5_plus_monthly",
        tierNumber: 0,
        title: "Ditto Plus",
      },
    ]
    mocks.purchases.getOfferings.mockResolvedValue({
      all: {
        v5_default: {
          identifier: "v5_default",
          availablePackages: [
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
                title: "Ditto Plus",
              },
            },
          ],
        },
      },
      current: null,
    })

    render(() => <NativeRevenueCatBillingCard embedded />)

    fireEvent.click(
      screen.getByRole("button", { name: /Subscribe with Apple/i })
    )
    flush()

    await waitFor(() =>
      expect(mocks.purchases.purchasePackage).toHaveBeenCalledOnce()
    )
    expect(mocks.toast.success).not.toHaveBeenCalledWith(
      "Existing Apple subscription restored"
    )
    expect(
      screen.getByRole("button", { name: /Subscribe with Apple/i })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /Cancel subscription/i })
    ).not.toBeInTheDocument()
  })
})
