import type { CustomerInfo } from "@revenuecat/purchases-capacitor"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  getRevenueCatOwnershipConflictMessage,
  getRevenueCatStoreName,
  hasActiveRevenueCatEntitlement,
  hasActiveRevenueCatProduct,
  hasRevenueCatCancelledRenewal,
  initRevenueCatPurchases,
  isRevenueCatAndroidAvailable,
  isRevenueCatNativeAvailable,
  isRevenueCatOwnershipConflict,
  isRevenueCatPurchaseCancelled,
  isRevenueCatReceiptAlreadyInUse,
  loadRevenueCatCreditProducts,
  loadRevenueCatPlans,
  logOutRevenueCatPurchases,
  preflightRevenueCatSubscriptionPurchase,
  purchaseRevenueCatCreditProduct,
  purchaseRevenueCatPlan,
  resetRevenueCatPurchasesForTests,
  resolveActiveNativeV5Plan,
  resolveNativeV5PlanKeyForProduct,
  revenueCatProductIdsMatch,
  revenueCatPurchaseErrorSummary,
  syncRevenueCatCustomerInfo,
} from "./revenueCatPurchases"

const mocks = vi.hoisted(() => ({
  isNative: true,
  platform: "ios",
  purchases: {
    configure: vi.fn(() => Promise.resolve()),
    getAppUserID: vi.fn(() => Promise.resolve({ appUserID: "user-1" })),
    getCustomerInfo: vi.fn(() =>
      Promise.resolve({ customerInfo: makeCustomerInfo() })
    ),
    getOfferings: vi.fn(),
    getProducts: vi.fn(),
    isConfigured: vi.fn(() => Promise.resolve({ isConfigured: false })),
    logIn: vi.fn(() =>
      Promise.resolve({ created: false, customerInfo: makeCustomerInfo() })
    ),
    logOut: vi.fn(() => Promise.resolve({ customerInfo: makeCustomerInfo() })),
    purchasePackage: vi.fn(),
    purchaseStoreProduct: vi.fn(),
    invalidateCustomerInfoCache: vi.fn(() => Promise.resolve()),
    setEmail: vi.fn(() => Promise.resolve()),
    setLogHandler: vi.fn(() => Promise.resolve()),
    setLogLevel: vi.fn(() => Promise.resolve()),
    syncPurchases: vi.fn(() => Promise.resolve()),
  },
}))

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    getPlatform: () => mocks.platform,
    isNativePlatform: () => mocks.isNative,
  },
}))

vi.mock("@revenuecat/purchases-capacitor", () => ({
  LOG_LEVEL: { DEBUG: "DEBUG" },
  PACKAGE_TYPE: {
    ANNUAL: "ANNUAL",
    CUSTOM: "CUSTOM",
    MONTHLY: "MONTHLY",
  },
  PURCHASES_ERROR_CODE: {
    LOG_OUT_ANONYMOUS_USER_ERROR: "22",
    PURCHASE_CANCELLED_ERROR: "1",
  },
  PRODUCT_CATEGORY: {
    NON_SUBSCRIPTION: "NON_SUBSCRIPTION",
    SUBSCRIPTION: "SUBSCRIPTION",
  },
  STORE_REPLACEMENT_MODE: {
    CHARGE_PRORATED_PRICE: "CHARGE_PRORATED_PRICE",
    DEFERRED: "DEFERRED",
  },
  Purchases: mocks.purchases,
}))

function makeCustomerInfo(
  active: Record<string, unknown> = {},
  overrides: Partial<{
    activeSubscriptions: string[]
    allPurchasedProductIdentifiers: string[]
    managementURL: string | null
    nonSubscriptionTransactions: Array<{
      productIdentifier: string
      purchaseDate: string
      purchaseToken: string | null
      transactionIdentifier: string
    }>
    subscriptionsByProductIdentifier: Record<string, unknown>
  }> = {}
): CustomerInfo {
  return {
    activeSubscriptions: overrides.activeSubscriptions ?? [],
    allPurchasedProductIdentifiers:
      overrides.allPurchasedProductIdentifiers ?? [],
    allExpirationDates: {},
    allPurchaseDates: {},
    entitlements: { active, all: {}, verification: "NOT_REQUESTED" },
    firstSeen: "2026-06-18T12:00:00Z",
    latestExpirationDate: null,
    managementURL: overrides.managementURL ?? null,
    nonSubscriptionTransactions: overrides.nonSubscriptionTransactions ?? [],
    originalAppUserId: "user-1",
    originalApplicationVersion: null,
    originalPurchaseDate: null,
    requestDate: "2026-06-18T12:00:00Z",
    subscriptionsByProductIdentifier:
      overrides.subscriptionsByProductIdentifier ?? {},
  } as CustomerInfo
}

function makeStoreProduct(overrides: Record<string, unknown> = {}) {
  return {
    currencyCode: "USD",
    description: "10B Ditto credits",
    discounts: null,
    identifier: "ditto_credits_10",
    introPrice: null,
    price: 9.99,
    pricePerMonth: null,
    pricePerMonthString: null,
    pricePerWeek: null,
    pricePerWeekString: null,
    pricePerYear: null,
    pricePerYearString: null,
    priceString: "$9.99",
    productCategory: "NON_SUBSCRIPTION",
    productType: "CONSUMABLE",
    subscriptionOptions: null,
    subscriptionPeriod: null,
    title: "Ditto Credits (Ditto)",
    ...overrides,
  }
}

function makePackage(overrides: Record<string, unknown> = {}) {
  return {
    identifier: "$rc_monthly",
    packageType: "MONTHLY",
    offeringIdentifier: "default",
    presentedOfferingContext: {
      offeringIdentifier: "default",
      placementIdentifier: null,
      targetingContext: null,
    },
    product: {
      currencyCode: "USD",
      description: "Monthly Ditto access",
      identifier: "ditto_plus_monthly",
      introPrice: null,
      price: 9.99,
      priceString: "$9.99",
      subscriptionPeriod: "P1M",
      title: "Ditto Plus (Ditto)",
    },
    webCheckoutUrl: null,
    ...overrides,
  }
}

describe("revenueCatPurchases", () => {
  beforeEach(() => {
    mocks.isNative = true
    mocks.platform = "ios"
    vi.clearAllMocks()
    vi.stubEnv("VITE_REVENUECAT_APPLE_API_KEY", "appl_test_key")
    vi.stubEnv("VITE_REVENUECAT_ENTITLEMENT_PRO", "pro")
    vi.stubEnv("VITE_REVENUECAT_DEFAULT_OFFERING", "default")
    resetRevenueCatPurchasesForTests()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
  })

  it("recognizes RevenueCat receipt-already-in-use errors as ownership conflicts", () => {
    const error = {
      userInfo: {
        errorCode: 7,
        localizedDescription: "Receipt already in use",
      },
    }

    expect(isRevenueCatReceiptAlreadyInUse(error)).toBe(true)
    expect(isRevenueCatOwnershipConflict(error)).toBe(true)
  })

  it("does not configure RevenueCat outside native iOS", async () => {
    mocks.isNative = false

    await initRevenueCatPurchases("user-1")

    expect(mocks.purchases.configure).not.toHaveBeenCalled()
  })

  it("configures RevenueCat once for the Firebase UID", async () => {
    await initRevenueCatPurchases("user-1", "user@example.com")
    await initRevenueCatPurchases("user-1", "user@example.com")

    expect(mocks.purchases.configure).toHaveBeenCalledOnce()
    expect(mocks.purchases.configure).toHaveBeenCalledWith({
      apiKey: "appl_test_key",
      appUserID: "user-1",
      diagnosticsEnabled: true,
    })
    expect(mocks.purchases.setEmail).toHaveBeenCalledWith({
      email: "user@example.com",
    })
  })

  it("does not log out the RevenueCat SDK and create an anonymous user on sign out", async () => {
    await initRevenueCatPurchases("user-1", "user@example.com")
    await logOutRevenueCatPurchases()

    mocks.purchases.isConfigured.mockResolvedValueOnce({ isConfigured: true })
    mocks.purchases.getAppUserID.mockResolvedValueOnce({ appUserID: "user-1" })

    await initRevenueCatPurchases("user-2", "next@example.com")

    expect(mocks.purchases.logOut).not.toHaveBeenCalled()
    expect(mocks.purchases.logIn).toHaveBeenCalledWith({
      appUserID: "user-2",
    })
  })

  it("maps offerings into stable native purchase plans without inventing price-rank tiers", async () => {
    mocks.purchases.getOfferings.mockResolvedValue({
      all: {
        default: {
          availablePackages: [
            makePackage({
              product: {
                ...makePackage().product,
                introPrice: {
                  periodNumberOfUnits: 7,
                  periodUnit: "DAY",
                  price: 0,
                  priceString: "$0.00",
                },
              },
            }),
          ],
        },
      },
      current: null,
    })

    const plans = await loadRevenueCatPlans("user-1")

    expect(plans).toEqual([
      expect.objectContaining({
        billingPeriod: "monthly",
        catalog: "legacy",
        description: "Monthly Ditto access",
        introOfferText: "7 days free",
        periodText: "Monthly",
        price: 9.99,
        priceText: "$9.99",
        currencyCode: "USD",
        productId: "ditto_plus_monthly",
        tierNumber: 0,
        title: "Ditto Plus",
      }),
    ])
  })

  it("maps v5 and legacy offerings explicitly by product ID rather than price rank", async () => {
    vi.stubEnv(
      "VITE_REVENUECAT_V5_PRODUCT_PLAN_MAP",
      JSON.stringify({
        ditto_v5_plus_monthly: "solo",
        ditto_v5_pro_monthly: "pro",
      })
    )
    vi.stubEnv(
      "VITE_REVENUECAT_LEGACY_PRODUCT_TIER_MAP",
      JSON.stringify({
        ditto_basic_monthly: 1,
        ditto_basic_annual: 1,
      })
    )
    const monthlyPro = makePackage({
      identifier: "pro_monthly",
      product: {
        ...makePackage().product,
        identifier: "ditto_v5_pro_monthly",
        price: 99.99,
        priceString: "$99.99",
        title: "Ditto Pro (Ditto)",
      },
    })
    const monthlyPlus = makePackage({
      identifier: "plus_monthly",
      product: {
        ...makePackage().product,
        identifier: "ditto_v5_plus_monthly",
        price: 19.99,
        priceString: "$19.99",
        title: "Ditto Plus (Ditto)",
      },
    })
    const monthlyBasic = makePackage({
      identifier: "$rc_monthly_basic",
      product: {
        ...makePackage().product,
        identifier: "ditto_basic_monthly",
        price: 4.99,
        priceString: "$4.99",
        title: "Ditto Spark (Ditto)",
      },
    })
    const annualBasic = makePackage({
      identifier: "$rc_annual_basic",
      packageType: "ANNUAL",
      product: {
        ...makePackage().product,
        description: "Annual Ditto access",
        identifier: "ditto_basic_annual",
        price: 49.99,
        priceString: "$49.99",
        pricePerMonthString: "$4.17",
        subscriptionPeriod: "P1Y",
        title: "Ditto Spark Annual (Ditto)",
      },
    })
    mocks.purchases.getOfferings.mockResolvedValue({
      all: {
        default: {
          availablePackages: [
            monthlyPro,
            annualBasic,
            monthlyBasic,
            monthlyPlus,
          ],
        },
      },
      current: null,
    })

    const plans = await loadRevenueCatPlans("user-1")

    expect(
      plans.map((plan) => ({
        billingPeriod: plan.billingPeriod,
        catalog: plan.catalog,
        planKey: plan.planKey,
        productId: plan.productId,
        tierNumber: plan.tierNumber,
      }))
    ).toEqual([
      {
        billingPeriod: "monthly",
        catalog: "v5",
        planKey: "solo",
        productId: "ditto_v5_plus_monthly",
        tierNumber: 0,
      },
      {
        billingPeriod: "monthly",
        catalog: "v5",
        planKey: "pro",
        productId: "ditto_v5_pro_monthly",
        tierNumber: 0,
      },
      {
        billingPeriod: "monthly",
        catalog: "legacy",
        planKey: undefined,
        productId: "ditto_basic_monthly",
        tierNumber: 1,
      },
      {
        billingPeriod: "yearly",
        catalog: "legacy",
        planKey: undefined,
        productId: "ditto_basic_annual",
        tierNumber: 1,
      },
    ])
    expect(plans[3]?.pricePerMonthText).toBe("$4.17")
  })

  it("never confuses legacy entitlement 'pro' with v5 plan key 'pro'", () => {
    vi.stubEnv(
      "VITE_REVENUECAT_V5_PRODUCT_PLAN_MAP",
      JSON.stringify({
        ditto_v5_plus_monthly: "solo",
        ditto_v5_pro_monthly: "pro",
      })
    )

    const legacyCustomer = makeCustomerInfo(
      { pro: { productIdentifier: "ditto_spark_monthly" } },
      { activeSubscriptions: ["ditto_spark_monthly"] }
    )
    expect(resolveActiveNativeV5Plan(legacyCustomer)).toBeNull()

    const v5PlusCustomer = makeCustomerInfo(
      { pro: { productIdentifier: "ditto_v5_plus_monthly" } },
      { activeSubscriptions: ["ditto_v5_plus_monthly"] }
    )
    expect(resolveActiveNativeV5Plan(v5PlusCustomer)).toEqual({
      planKey: "solo",
      productId: "ditto_v5_plus_monthly",
    })

    vi.stubEnv(
      "VITE_REVENUECAT_V5_ENTITLEMENT_PLAN_MAP",
      JSON.stringify({ v5_pro: "pro" })
    )
    const v5EntitlementCustomer = makeCustomerInfo({
      v5_pro: { productIdentifier: "ditto_v5_pro_custom" },
    })
    expect(resolveActiveNativeV5Plan(v5EntitlementCustomer)).toEqual({
      planKey: "pro",
      productId: "ditto_v5_pro_custom",
    })
  })

  it("caches offering metadata v5 product/entitlement maps for active-plan and entitlement lookups", async () => {
    vi.stubEnv("VITE_REVENUECAT_DEFAULT_OFFERING", "v5_default")
    vi.stubEnv("VITE_REVENUECAT_V5_PRODUCT_PLAN_MAP", "")
    vi.stubEnv("VITE_REVENUECAT_V5_ENTITLEMENT_PLAN_MAP", "")

    mocks.purchases.getOfferings.mockResolvedValue({
      all: {
        v5_default: {
          identifier: "v5_default",
          metadata: {
            v5ProductPlans: {
              ditto_v5_plus_custom: "solo",
            },
            v5EntitlementPlans: {
              v5_plus_custom: "solo",
            },
          },
          availablePackages: [
            makePackage({
              identifier: "plus_monthly",
              offeringIdentifier: "v5_default",
              product: {
                ...makePackage().product,
                identifier: "ditto_v5_plus_custom",
                price: 19.99,
                priceString: "$19.99",
                title: "Ditto Plus (Ditto)",
              },
            }),
          ],
        },
      },
      current: null,
    })

    const plans = await loadRevenueCatPlans("user-1")
    expect(plans).toHaveLength(1)
    expect(plans[0]).toMatchObject({
      catalog: "v5",
      planKey: "solo",
      productId: "ditto_v5_plus_custom",
    })
    expect(resolveNativeV5PlanKeyForProduct("ditto_v5_plus_custom")).toBe(
      "solo"
    )

    const customer = makeCustomerInfo(
      { v5_plus_custom: { productIdentifier: "ditto_v5_plus_custom" } },
      { activeSubscriptions: ["ditto_v5_plus_custom"] }
    )
    expect(resolveActiveNativeV5Plan(customer)).toEqual({
      planKey: "solo",
      productId: "ditto_v5_plus_custom",
    })
    expect(hasActiveRevenueCatEntitlement(customer)).toBe(true)
  })

  it("falls back to offerings.current when the preferred v5 offering is absent or empty", async () => {
    vi.stubEnv("VITE_REVENUECAT_DEFAULT_OFFERING", "v5_default")

    const fallbackPackage = makePackage({
      identifier: "spark_monthly",
      offeringIdentifier: "default",
      product: {
        ...makePackage().product,
        identifier: "ditto_spark_monthly",
        title: "Ditto Spark (Ditto)",
      },
    })
    mocks.purchases.getOfferings.mockResolvedValue({
      all: {
        v5_default: {
          identifier: "v5_default",
          availablePackages: [],
        },
        default: {
          identifier: "default",
          availablePackages: [fallbackPackage],
        },
      },
      current: {
        identifier: "default",
        availablePackages: [fallbackPackage],
      },
    })

    const plans = await loadRevenueCatPlans("user-1")
    expect(plans).toHaveLength(1)
    expect(plans[0]?.productId).toBe("ditto_spark_monthly")
  })

  it("purchases the cached package and detects the active entitlement", async () => {
    const aPackage = makePackage()
    mocks.purchases.getOfferings.mockResolvedValue({
      all: {
        default: {
          availablePackages: [aPackage],
        },
      },
      current: null,
    })
    mocks.purchases.purchasePackage.mockResolvedValue({
      customerInfo: makeCustomerInfo({ pro: { isActive: true } }),
      productIdentifier: "ditto_plus_monthly",
      transaction: {},
    })

    const [plan] = await loadRevenueCatPlans("user-1")
    const result = await purchaseRevenueCatPlan("user-1", plan.id)

    expect(mocks.purchases.purchasePackage).toHaveBeenCalledWith({ aPackage })
    expect(result.entitlementActive).toBe(true)
    expect(result.productActive).toBe(false)
    expect(result.purchaseActive).toBe(true)
  })

  it("loads and purchases non-subscription credit products", async () => {
    const product = makeStoreProduct()
    mocks.purchases.getProducts.mockResolvedValue({
      products: [product],
    })
    mocks.purchases.purchaseStoreProduct.mockResolvedValue({
      customerInfo: makeCustomerInfo(),
      productIdentifier: "ditto_credits_10",
      transaction: {
        productIdentifier: "ditto_credits_10",
        purchaseDate: "2026-07-06T12:00:00Z",
        purchaseToken: null,
        transactionIdentifier: "txn_1",
      },
    })

    const result = await purchaseRevenueCatCreditProduct(
      "user-1",
      "ditto_credits_10"
    )

    expect(mocks.purchases.getProducts).toHaveBeenCalledWith({
      productIdentifiers: ["ditto_credits_10"],
      type: "NON_SUBSCRIPTION",
    })
    expect(mocks.purchases.purchaseStoreProduct).toHaveBeenCalledWith({
      product,
    })
    expect(result).toEqual(
      expect.objectContaining({
        productIdentifier: "ditto_credits_10",
        purchaseDate: "2026-07-06T12:00:00Z",
        purchaseToken: null,
        transactionIdentifier: "txn_1",
      })
    )
  })

  it("recovers a recorded credit transaction when RevenueCat rejects after purchase", async () => {
    const product = makeStoreProduct()
    const recoveredCustomerInfo = makeCustomerInfo(
      {},
      {
        nonSubscriptionTransactions: [
          {
            productIdentifier: "ditto_credits_10",
            purchaseDate: new Date().toISOString(),
            purchaseToken: null,
            transactionIdentifier: "txn_recovered",
          },
        ],
      }
    )
    mocks.purchases.getProducts.mockResolvedValue({
      products: [product],
    })
    mocks.purchases.purchaseStoreProduct.mockRejectedValue({
      code: "2",
      message: "Store failed after recording transaction",
    })
    mocks.purchases.getCustomerInfo
      .mockResolvedValueOnce({ customerInfo: makeCustomerInfo() })
      .mockResolvedValueOnce({ customerInfo: recoveredCustomerInfo })

    const result = await purchaseRevenueCatCreditProduct(
      "user-1",
      "ditto_credits_10"
    )

    expect(mocks.purchases.syncPurchases).toHaveBeenCalledOnce()
    expect(mocks.purchases.invalidateCustomerInfoCache).toHaveBeenCalledOnce()
    expect(result).toEqual(
      expect.objectContaining({
        customerInfo: recoveredCustomerInfo,
        productIdentifier: "ditto_credits_10",
        purchaseToken: null,
        transactionIdentifier: "txn_recovered",
      })
    )
  })

  it("does not sync or recover credit purchases when RevenueCat reports cancellation", async () => {
    const product = makeStoreProduct()
    const cancellation = {
      code: "1",
      userCancelled: true,
    }
    mocks.purchases.getProducts.mockResolvedValue({
      products: [product],
    })
    mocks.purchases.purchaseStoreProduct.mockRejectedValue(cancellation)

    await expect(
      purchaseRevenueCatCreditProduct("user-1", "ditto_credits_10")
    ).rejects.toBe(cancellation)

    expect(mocks.purchases.syncPurchases).not.toHaveBeenCalled()
    expect(mocks.purchases.invalidateCustomerInfoCache).not.toHaveBeenCalled()
  })

  it("times out when StoreKit never returns credit products", async () => {
    vi.useFakeTimers()
    mocks.purchases.getProducts.mockReturnValue(new Promise(() => {}))

    const products = loadRevenueCatCreditProducts("user-1", [
      "ditto_credits_10",
    ])
    const error = products.catch((error: unknown) => error)

    await vi.advanceTimersByTimeAsync(15_001)

    await expect(error).resolves.toEqual(
      expect.objectContaining({
        message: "Timed out loading App Store credit products.",
      })
    )
  })

  it("rejects credit purchases without a transaction identifier", async () => {
    mocks.purchases.getProducts.mockResolvedValue({
      products: [makeStoreProduct()],
    })
    mocks.purchases.purchaseStoreProduct.mockResolvedValue({
      customerInfo: makeCustomerInfo(),
      productIdentifier: "ditto_credits_10",
      transaction: {
        productIdentifier: "ditto_credits_10",
        purchaseDate: "2026-07-06T12:00:00Z",
        purchaseToken: null,
        transactionIdentifier: "",
      },
    })

    await expect(
      purchaseRevenueCatCreditProduct("user-1", "ditto_credits_10")
    ).rejects.toThrow("transaction identifier")
  })

  it("treats an active subscription SKU as an active purchase without an entitlement", async () => {
    const aPackage = makePackage()
    mocks.purchases.getOfferings.mockResolvedValue({
      all: {
        default: {
          availablePackages: [aPackage],
        },
      },
      current: null,
    })
    mocks.purchases.purchasePackage.mockResolvedValue({
      customerInfo: makeCustomerInfo(
        {},
        { activeSubscriptions: ["ditto_plus_monthly"] }
      ),
      productIdentifier: "ditto_plus_monthly",
      transaction: {},
    })

    const [plan] = await loadRevenueCatPlans("user-1")
    const result = await purchaseRevenueCatPlan("user-1", plan.id)

    expect(result.entitlementActive).toBe(false)
    expect(result.productActive).toBe(true)
    expect(result.purchaseActive).toBe(true)
    expect(mocks.purchases.syncPurchases).not.toHaveBeenCalled()
  })

  it("syncs and reloads customer info when purchase result is stale", async () => {
    const aPackage = makePackage()
    mocks.purchases.getOfferings.mockResolvedValue({
      all: {
        default: {
          availablePackages: [aPackage],
        },
      },
      current: null,
    })
    mocks.purchases.purchasePackage.mockResolvedValue({
      customerInfo: makeCustomerInfo(),
      productIdentifier: "ditto_plus_monthly",
      transaction: {},
    })
    mocks.purchases.getCustomerInfo.mockResolvedValueOnce({
      customerInfo: makeCustomerInfo(),
    })
    mocks.purchases.getCustomerInfo.mockResolvedValueOnce({
      customerInfo: makeCustomerInfo({ pro: { isActive: true } }),
    })

    const [plan] = await loadRevenueCatPlans("user-1")
    const result = await purchaseRevenueCatPlan("user-1", plan.id)

    expect(mocks.purchases.syncPurchases).toHaveBeenCalledOnce()
    expect(mocks.purchases.invalidateCustomerInfoCache).toHaveBeenCalledOnce()
    expect(result.entitlementActive).toBe(true)
    expect(result.productActive).toBe(false)
    expect(result.purchaseActive).toBe(true)
  })

  it("syncs and reloads customer info until an active subscription SKU appears", async () => {
    const aPackage = makePackage()
    mocks.purchases.getOfferings.mockResolvedValue({
      all: {
        default: {
          availablePackages: [aPackage],
        },
      },
      current: null,
    })
    mocks.purchases.purchasePackage.mockResolvedValue({
      customerInfo: makeCustomerInfo(),
      productIdentifier: "ditto_plus_monthly",
      transaction: {},
    })
    mocks.purchases.getCustomerInfo.mockResolvedValueOnce({
      customerInfo: makeCustomerInfo(),
    })
    mocks.purchases.getCustomerInfo.mockResolvedValueOnce({
      customerInfo: makeCustomerInfo(
        {},
        { activeSubscriptions: ["ditto_plus_monthly"] }
      ),
    })

    const [plan] = await loadRevenueCatPlans("user-1")
    const result = await purchaseRevenueCatPlan("user-1", plan.id)

    expect(mocks.purchases.syncPurchases).toHaveBeenCalledOnce()
    expect(mocks.purchases.invalidateCustomerInfoCache).toHaveBeenCalledOnce()
    expect(result.entitlementActive).toBe(false)
    expect(result.productActive).toBe(true)
    expect(result.purchaseActive).toBe(true)
  })

  it("forces a RevenueCat sync and customer info reload", async () => {
    const syncedCustomerInfo = makeCustomerInfo(
      {},
      { activeSubscriptions: ["ditto_plus_monthly"] }
    )
    mocks.purchases.getCustomerInfo.mockResolvedValueOnce({
      customerInfo: makeCustomerInfo(),
    })
    mocks.purchases.getCustomerInfo.mockResolvedValueOnce({
      customerInfo: syncedCustomerInfo,
    })

    const result = await syncRevenueCatCustomerInfo(
      "user-1",
      "subscription management"
    )

    expect(mocks.purchases.syncPurchases).toHaveBeenCalledOnce()
    expect(mocks.purchases.invalidateCustomerInfoCache).toHaveBeenCalledOnce()
    expect(result).toBe(syncedCustomerInfo)
  })

  it("fails subscription preflight when the Apple receipt belongs to another account", async () => {
    const ownershipConflict = {
      code: "7",
      message: "Receipt already in use",
    }
    mocks.purchases.syncPurchases.mockRejectedValueOnce(ownershipConflict)

    await expect(
      preflightRevenueCatSubscriptionPurchase("user-1")
    ).rejects.toBe(ownershipConflict)

    expect(mocks.purchases.invalidateCustomerInfoCache).not.toHaveBeenCalled()
    expect(mocks.purchases.getCustomerInfo).toHaveBeenCalledOnce()
  })

  it("allows subscription preflight to continue when a fresh sandbox account has no receipt", async () => {
    mocks.purchases.syncPurchases.mockRejectedValueOnce({
      code: "9",
      message: "Missing receipt file",
    })

    await expect(
      preflightRevenueCatSubscriptionPurchase("user-1")
    ).resolves.toBeUndefined()

    expect(mocks.purchases.syncPurchases).toHaveBeenCalledOnce()
    expect(mocks.purchases.invalidateCustomerInfoCache).not.toHaveBeenCalled()
  })

  it("fails subscription preflight closed when receipt ownership cannot be checked", async () => {
    const networkError = {
      code: "10",
      message: "Network error",
    }
    mocks.purchases.syncPurchases.mockRejectedValueOnce(networkError)

    await expect(
      preflightRevenueCatSubscriptionPurchase("user-1")
    ).rejects.toBe(networkError)
  })

  it("detects an active RevenueCat subscription with renewal disabled", () => {
    const customerInfo = makeCustomerInfo(
      {},
      {
        activeSubscriptions: ["ditto_plus_monthly"],
        subscriptionsByProductIdentifier: {
          ditto_plus_monthly: {
            unsubscribeDetectedAt: null,
            willRenew: false,
          },
        },
      }
    )

    expect(hasRevenueCatCancelledRenewal(customerInfo)).toBe(true)
  })

  it("recognizes purchase cancellation errors", () => {
    expect(isRevenueCatPurchaseCancelled({ code: "1" })).toBe(true)
    expect(isRevenueCatPurchaseCancelled({ userCancelled: true })).toBe(true)
    expect(isRevenueCatPurchaseCancelled(new Error("Store failed"))).toBe(false)
  })

  it("summarizes RevenueCat purchase errors for native diagnostics", () => {
    expect(
      revenueCatPurchaseErrorSummary({
        code: "5",
        message: "The product is not available in the current storefront.",
      })
    ).toBe(
      "Store reported product not available for purchase (code 5): The product is not available in the current storefront."
    )
    expect(
      revenueCatPurchaseErrorSummary({
        code: "1",
        userCancelled: true,
      })
    ).toBe("Store reported purchase cancelled (code 1).")
  })

  it("keeps Android RevenueCat inert until VITE_REVENUECAT_GOOGLE_API_KEY is configured", async () => {
    mocks.isNative = true
    mocks.platform = "android"
    vi.stubEnv("VITE_REVENUECAT_GOOGLE_API_KEY", "")

    expect(isRevenueCatAndroidAvailable()).toBe(false)
    expect(isRevenueCatNativeAvailable()).toBe(false)

    await initRevenueCatPurchases("user-1", "android@example.com")
    expect(mocks.purchases.configure).not.toHaveBeenCalled()
  })

  it("configures Android RevenueCat with Google Play API key and resolves Play base-plan product IDs", async () => {
    mocks.isNative = true
    mocks.platform = "android"
    vi.stubEnv("VITE_REVENUECAT_GOOGLE_API_KEY", "goog_test_key")
    vi.stubEnv(
      "VITE_REVENUECAT_V5_PRODUCT_PLAN_MAP",
      JSON.stringify({
        ditto_v5_plus_monthly: "solo",
        ditto_v5_pro_monthly: "pro",
      })
    )

    expect(isRevenueCatAndroidAvailable()).toBe(true)
    expect(isRevenueCatNativeAvailable()).toBe(true)
    expect(getRevenueCatStoreName()).toBe("Google Play")
    expect(getRevenueCatOwnershipConflictMessage()).toContain("Google Play")

    const playPlusPackage = makePackage({
      identifier: "plus_monthly",
      product: {
        ...makePackage().product,
        identifier: "ditto_v5_plus_monthly:monthly",
        price: 19.0,
        priceString: "$19.00",
        title: "Ditto Plus (Ditto)",
      },
    })
    const playProPackage = makePackage({
      identifier: "pro_monthly",
      product: {
        ...makePackage().product,
        identifier: "ditto_v5_pro_monthly:monthly",
        price: 97.0,
        priceString: "$97.00",
        title: "Ditto Pro (Ditto)",
      },
    })
    mocks.purchases.getOfferings.mockResolvedValue({
      all: {
        default: {
          availablePackages: [playProPackage, playPlusPackage],
        },
      },
      current: null,
    })

    const plans = await loadRevenueCatPlans("user-1")

    expect(mocks.purchases.configure).toHaveBeenCalledWith({
      apiKey: "goog_test_key",
      appUserID: "user-1",
      diagnosticsEnabled: true,
    })
    expect(
      plans.map((p) => ({
        catalog: p.catalog,
        planKey: p.planKey,
        productId: p.productId,
      }))
    ).toEqual([
      {
        catalog: "v5",
        planKey: "solo",
        productId: "ditto_v5_plus_monthly:monthly",
      },
      {
        catalog: "v5",
        planKey: "pro",
        productId: "ditto_v5_pro_monthly:monthly",
      },
    ])

    const playCustomer = makeCustomerInfo(
      {},
      { activeSubscriptions: ["ditto_v5_plus_monthly:monthly"] }
    )
    expect(resolveActiveNativeV5Plan(playCustomer)).toEqual({
      planKey: "solo",
      productId: "ditto_v5_plus_monthly:monthly",
    })
    expect(
      hasActiveRevenueCatProduct(playCustomer, "ditto_v5_plus_monthly")
    ).toBe(true)
    expect(
      revenueCatProductIdsMatch(
        "ditto_v5_plus_monthly:monthly",
        "ditto_v5_plus_monthly:yearly"
      )
    ).toBe(false)

    // Android upgrade sends storeProductChangeInfo with base subscription ID.
    mocks.purchases.purchasePackage.mockResolvedValue({
      customerInfo: makeCustomerInfo(
        {},
        { activeSubscriptions: ["ditto_v5_pro_monthly:monthly"] }
      ),
      productIdentifier: "ditto_v5_pro_monthly:monthly",
      transaction: {},
    })
    await purchaseRevenueCatPlan("user-1", plans[1].id, {
      oldProductIdentifier: "ditto_v5_plus_monthly:monthly",
      replacementMode: "immediate",
    })
    expect(mocks.purchases.purchasePackage).toHaveBeenCalledWith({
      aPackage: playProPackage,
      storeProductChangeInfo: {
        oldProductIdentifier: "ditto_v5_plus_monthly",
        replacementMode: "CHARGE_PRORATED_PRICE",
      },
    })

    // Base-only old ID switching to a suffixed base plan on the same subscription ID
    // must still include storeProductChangeInfo (not be suppressed by base-ID matching).
    const playPlusYearlyPackage = makePackage({
      identifier: "plus_yearly",
      packageType: "ANNUAL",
      product: {
        ...makePackage().product,
        identifier: "ditto_v5_plus_monthly:yearly",
        price: 190.0,
        priceString: "$190.00",
        subscriptionPeriod: "P1Y",
        title: "Ditto Plus Yearly (Ditto)",
      },
    })
    mocks.purchases.getOfferings.mockResolvedValueOnce({
      all: {
        default: {
          availablePackages: [playPlusYearlyPackage],
        },
      },
      current: null,
    })
    mocks.purchases.purchasePackage.mockClear()
    mocks.purchases.purchasePackage.mockResolvedValueOnce({
      customerInfo: makeCustomerInfo(
        {},
        { activeSubscriptions: ["ditto_v5_plus_monthly:yearly"] }
      ),
      productIdentifier: "ditto_v5_plus_monthly:yearly",
      transaction: {},
    })
    const [yearlyPlan] = await loadRevenueCatPlans("user-1")
    await purchaseRevenueCatPlan("user-1", yearlyPlan.id, {
      oldProductIdentifier: "ditto_v5_plus_monthly",
      replacementMode: "deferred",
    })
    expect(mocks.purchases.purchasePackage).toHaveBeenCalledWith({
      aPackage: playPlusYearlyPackage,
      storeProductChangeInfo: {
        oldProductIdentifier: "ditto_v5_plus_monthly",
        replacementMode: "DEFERRED",
      },
    })
  })

  it("keeps configured env v5 maps authoritative over conflicting offering metadata", async () => {
    vi.stubEnv(
      "VITE_REVENUECAT_V5_PRODUCT_PLAN_MAP",
      JSON.stringify({ ditto_v5_plus_monthly: "solo" })
    )
    vi.stubEnv(
      "VITE_REVENUECAT_V5_ENTITLEMENT_PLAN_MAP",
      JSON.stringify({ v5_plus: "solo" })
    )

    const v5Offering = {
      identifier: "v5_default",
      metadata: {
        v5ProductPlans: {
          ditto_v5_plus_monthly: "pro",
          ditto_v5_pro_monthly: "pro",
        },
        v5EntitlementPlans: {
          v5_plus: "pro",
          v5_pro: "pro",
        },
      },
      availablePackages: [
        makePackage({
          identifier: "plus_monthly",
          offeringIdentifier: "v5_default",
          product: {
            ...makePackage().product,
            identifier: "ditto_v5_plus_monthly",
            title: "Ditto Plus",
            price: 19.99,
            priceString: "$19.99",
          },
        }),
      ],
    }
    mocks.purchases.getOfferings.mockResolvedValue({
      all: {
        v5_default: v5Offering,
      },
      current: v5Offering,
    })

    await loadRevenueCatPlans("user-1")

    expect(resolveNativeV5PlanKeyForProduct("ditto_v5_plus_monthly")).toBe(
      "solo"
    )
    expect(resolveNativeV5PlanKeyForProduct("ditto_v5_pro_monthly")).toBe("pro")
    expect(
      resolveActiveNativeV5Plan(
        makeCustomerInfo({
          v5_plus: { productIdentifier: "ditto_v5_plus_monthly" },
        })
      )
    ).toEqual({
      planKey: "solo",
      productId: "ditto_v5_plus_monthly",
    })
    expect(
      resolveActiveNativeV5Plan(
        makeCustomerInfo({
          v5_pro: { productIdentifier: "ditto_v5_pro_monthly" },
        })
      )
    ).toEqual({
      planKey: "pro",
      productId: "ditto_v5_pro_monthly",
    })
  })

  it("retains cached v5 offering metadata when a subsequent fallback offering omits metadata", async () => {
    const v5Offering = {
      identifier: "default",
      metadata: {
        v5ProductPlans: {
          ditto_v5_plus_cached: "solo",
        },
        v5EntitlementPlans: {
          v5_plus_cached: "solo",
        },
      },
      availablePackages: [
        makePackage({
          identifier: "plus_monthly",
          offeringIdentifier: "default",
          product: {
            ...makePackage().product,
            identifier: "ditto_v5_plus_cached",
            title: "Ditto Plus",
            price: 19.99,
            priceString: "$19.99",
          },
        }),
      ],
    }
    mocks.purchases.getOfferings
      .mockResolvedValueOnce({
        all: { default: v5Offering },
        current: v5Offering,
      })
      .mockResolvedValueOnce({
        all: {
          default: {
            identifier: "default",
            availablePackages: [],
          },
        },
        current: {
          identifier: "fallback_legacy",
          availablePackages: [
            makePackage({
              identifier: "spark_monthly",
              offeringIdentifier: "fallback_legacy",
              product: {
                ...makePackage().product,
                identifier: "ditto_spark_monthly",
                title: "Ditto Spark",
                price: 4.99,
                priceString: "$4.99",
              },
            }),
          ],
        },
      })

    await loadRevenueCatPlans("user-1")
    await loadRevenueCatPlans("user-1")

    expect(resolveNativeV5PlanKeyForProduct("ditto_v5_plus_cached")).toBe(
      "solo"
    )
    expect(
      resolveActiveNativeV5Plan(
        makeCustomerInfo({
          v5_plus_cached: { productIdentifier: "ditto_v5_plus_cached" },
        })
      )
    ).toEqual({
      planKey: "solo",
      productId: "ditto_v5_plus_cached",
    })
  })

  it("retains cached v5 offering metadata when the preferred offering is republished without metadata", async () => {
    const plusPackage = makePackage({
      identifier: "plus_monthly",
      offeringIdentifier: "default",
      product: {
        ...makePackage().product,
        identifier: "ditto_v5_plus_cached",
        title: "Ditto Plus",
        price: 19.99,
        priceString: "$19.99",
      },
    })
    const withMetadata = {
      identifier: "default",
      metadata: {
        v5ProductPlans: { ditto_v5_plus_cached: "solo" },
        v5EntitlementPlans: { v5_plus_cached: "solo" },
      },
      availablePackages: [plusPackage],
    }
    const withoutMetadata = {
      identifier: "default",
      availablePackages: [plusPackage],
    }
    mocks.purchases.getOfferings
      .mockResolvedValueOnce({
        all: { default: withMetadata },
        current: withMetadata,
      })
      .mockResolvedValueOnce({
        all: { default: withoutMetadata },
        current: withoutMetadata,
      })

    await loadRevenueCatPlans("user-1")
    await loadRevenueCatPlans("user-1")

    expect(
      resolveActiveNativeV5Plan(
        makeCustomerInfo({
          v5_plus_cached: { productIdentifier: "ditto_v5_plus_cached" },
        })
      )
    ).toEqual({
      planKey: "solo",
      productId: "ditto_v5_plus_cached",
    })
  })

  it("updates offering product and entitlement caches atomically when a fallback supplies only one map", async () => {
    const v5Offering = {
      identifier: "default",
      metadata: {
        v5ProductPlans: {
          ditto_v5_plus_old: "solo",
        },
        v5EntitlementPlans: {
          v5_plus_old: "solo",
        },
      },
      availablePackages: [
        makePackage({
          identifier: "plus_monthly",
          offeringIdentifier: "default",
          product: {
            ...makePackage().product,
            identifier: "ditto_v5_plus_old",
            title: "Ditto Plus",
            price: 19.99,
            priceString: "$19.99",
          },
        }),
      ],
    }
    mocks.purchases.getOfferings
      .mockResolvedValueOnce({
        all: { default: v5Offering },
        current: v5Offering,
      })
      .mockResolvedValueOnce({
        all: {
          default: {
            identifier: "default",
            availablePackages: [],
          },
        },
        current: {
          identifier: "fallback_v5",
          metadata: {
            v5ProductPlans: {
              ditto_v5_pro_new: "pro",
            },
          },
          availablePackages: [
            makePackage({
              identifier: "pro_monthly",
              offeringIdentifier: "fallback_v5",
              product: {
                ...makePackage().product,
                identifier: "ditto_v5_pro_new",
                title: "Ditto Pro",
                price: 99.99,
                priceString: "$99.99",
              },
            }),
          ],
        },
      })

    await loadRevenueCatPlans("user-1")
    await loadRevenueCatPlans("user-1")

    expect(resolveNativeV5PlanKeyForProduct("ditto_v5_pro_new")).toBe("pro")
    expect(
      resolveNativeV5PlanKeyForProduct("ditto_v5_plus_old")
    ).toBeUndefined()
    expect(
      resolveActiveNativeV5Plan(
        makeCustomerInfo({
          v5_plus_old: { productIdentifier: "ditto_v5_plus_old" },
        })
      )
    ).toBeNull()
  })
})
