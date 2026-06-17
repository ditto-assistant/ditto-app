import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  initRevenueCatPurchases,
  isRevenueCatPurchaseCancelled,
  loadRevenueCatPlans,
  purchaseRevenueCatPlan,
  resetRevenueCatPurchasesForTests,
} from "./revenueCatPurchases"

const mocks = vi.hoisted(() => ({
  isNative: true,
  platform: "ios",
  purchases: {
    configure: vi.fn(() => Promise.resolve()),
    getAppUserID: vi.fn(() => Promise.resolve({ appUserID: "user-1" })),
    getOfferings: vi.fn(),
    isConfigured: vi.fn(() => Promise.resolve({ isConfigured: false })),
    logIn: vi.fn(() =>
      Promise.resolve({ created: false, customerInfo: makeCustomerInfo() })
    ),
    purchasePackage: vi.fn(),
    setLogLevel: vi.fn(() => Promise.resolve()),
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
  Purchases: mocks.purchases,
}))

function makeCustomerInfo(active: Record<string, unknown> = {}) {
  return {
    activeSubscriptions: [],
    allPurchasedProductIdentifiers: [],
    entitlements: { active, all: {}, verification: "NOT_REQUESTED" },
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

  it("does not configure RevenueCat outside native iOS", async () => {
    mocks.isNative = false

    await initRevenueCatPurchases("user-1")

    expect(mocks.purchases.configure).not.toHaveBeenCalled()
  })

  it("configures RevenueCat once for the Firebase UID", async () => {
    await initRevenueCatPurchases("user-1")
    await initRevenueCatPurchases("user-1")

    expect(mocks.purchases.configure).toHaveBeenCalledOnce()
    expect(mocks.purchases.configure).toHaveBeenCalledWith({
      apiKey: "appl_test_key",
      appUserID: "user-1",
    })
  })

  it("maps offerings into stable native purchase plans", async () => {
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
        description: "Monthly Ditto access",
        introOfferText: "7 days free",
        periodText: "Monthly",
        priceText: "$9.99",
        productId: "ditto_plus_monthly",
        title: "Ditto Plus",
      }),
    ])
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
  })

  it("recognizes purchase cancellation errors", () => {
    expect(isRevenueCatPurchaseCancelled({ code: "1" })).toBe(true)
    expect(isRevenueCatPurchaseCancelled({ userCancelled: true })).toBe(true)
    expect(isRevenueCatPurchaseCancelled(new Error("Store failed"))).toBe(false)
  })
})
