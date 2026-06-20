import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  getSubscriptionTiers,
  refreshRevenueCatSubscription,
  RevenueCatRefreshResponseSchema,
  SubscriptionResponseSchema,
} from "./subscriptions"

// ============================================================================
// Mock Setup
// ============================================================================

const mockFetchDittoAPIOrThrow = vi.fn()
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (...args: unknown[]) =>
    mockFetchDittoAPIOrThrow(...args),
}))

// ============================================================================
// Test Fixtures
// ============================================================================

function makeSubscriptionPrice(overrides: Record<string, unknown> = {}) {
  return {
    lookupKey: "pro_monthly",
    amount: 999,
    currency: "usd",
    interval: "month" as const,
    ...overrides,
  }
}

function makeSubscriptionTier(overrides: Record<string, unknown> = {}) {
  return {
    name: "Pro",
    description: "For power users",
    features: ["Unlimited messages", "Priority support", "All models"],
    prices: [
      makeSubscriptionPrice(),
      makeSubscriptionPrice({
        lookupKey: "pro_yearly",
        amount: 9999,
        interval: "year",
      }),
    ],
    mostPopular: true,
    planTier: 1,
    ...overrides,
  }
}

function makeSubscriptionResponse() {
  return {
    tiers: [
      makeSubscriptionTier({
        name: "Free",
        description: "Get started",
        features: ["Basic messages"],
        prices: [makeSubscriptionPrice({ lookupKey: "free", amount: 0 })],
        mostPopular: false,
        planTier: 0,
      }),
      makeSubscriptionTier(),
    ],
  }
}

// ============================================================================
// Schema Tests: SubscriptionResponseSchema
// ============================================================================

describe("SubscriptionResponseSchema", () => {
  it("parses a valid subscription response", () => {
    const response = makeSubscriptionResponse()
    const result = SubscriptionResponseSchema.parse(response)
    expect(result.tiers).toHaveLength(2)
  })

  it("parses a response with empty tiers array", () => {
    const response = { tiers: [] }
    const result = SubscriptionResponseSchema.parse(response)
    expect(result.tiers).toEqual([])
  })

  it("parses a single tier with monthly price", () => {
    const response = { tiers: [makeSubscriptionTier()] }
    const result = SubscriptionResponseSchema.parse(response)
    expect(result.tiers[0].name).toBe("Pro")
    expect(result.tiers[0].prices).toHaveLength(2)
  })

  it("parses a tier with empty features array", () => {
    const response = {
      tiers: [makeSubscriptionTier({ features: [] })],
    }
    const result = SubscriptionResponseSchema.parse(response)
    expect(result.tiers[0].features).toEqual([])
  })

  it("parses a tier with empty prices array", () => {
    const response = {
      tiers: [makeSubscriptionTier({ prices: [] })],
    }
    const result = SubscriptionResponseSchema.parse(response)
    expect(result.tiers[0].prices).toEqual([])
  })

  it("parses interval 'month'", () => {
    const price = makeSubscriptionPrice({ interval: "month" })
    const response = {
      tiers: [makeSubscriptionTier({ prices: [price] })],
    }
    const result = SubscriptionResponseSchema.parse(response)
    expect(result.tiers[0].prices[0].interval).toBe("month")
  })

  it("parses interval 'year'", () => {
    const price = makeSubscriptionPrice({ interval: "year" })
    const response = {
      tiers: [makeSubscriptionTier({ prices: [price] })],
    }
    const result = SubscriptionResponseSchema.parse(response)
    expect(result.tiers[0].prices[0].interval).toBe("year")
  })

  it("rejects invalid interval value", () => {
    const price = makeSubscriptionPrice({ interval: "weekly" })
    const response = {
      tiers: [makeSubscriptionTier({ prices: [price] })],
    }
    const result = SubscriptionResponseSchema.safeParse(response)
    expect(result.success).toBe(false)
  })

  it("rejects missing tiers field", () => {
    const result = SubscriptionResponseSchema.safeParse({})
    expect(result.success).toBe(false)
  })

  it("rejects tiers as null", () => {
    const result = SubscriptionResponseSchema.safeParse({ tiers: null })
    expect(result.success).toBe(false)
  })

  it("rejects tiers as string", () => {
    const result = SubscriptionResponseSchema.safeParse({
      tiers: "not-an-array",
    })
    expect(result.success).toBe(false)
  })

  it("rejects tier with missing name", () => {
    const { name: _, ...tier } = makeSubscriptionTier()
    const result = SubscriptionResponseSchema.safeParse({
      tiers: [tier],
    })
    expect(result.success).toBe(false)
  })

  it("rejects tier with missing description", () => {
    const { description: _, ...tier } = makeSubscriptionTier()
    const result = SubscriptionResponseSchema.safeParse({
      tiers: [tier],
    })
    expect(result.success).toBe(false)
  })

  it("rejects tier with missing features", () => {
    const { features: _, ...tier } = makeSubscriptionTier()
    const result = SubscriptionResponseSchema.safeParse({
      tiers: [tier],
    })
    expect(result.success).toBe(false)
  })

  it("rejects tier with missing prices", () => {
    const { prices: _, ...tier } = makeSubscriptionTier()
    const result = SubscriptionResponseSchema.safeParse({
      tiers: [tier],
    })
    expect(result.success).toBe(false)
  })

  it("rejects tier with missing mostPopular", () => {
    const { mostPopular: _, ...tier } = makeSubscriptionTier()
    const result = SubscriptionResponseSchema.safeParse({
      tiers: [tier],
    })
    expect(result.success).toBe(false)
  })

  it("rejects tier with missing planTier", () => {
    const { planTier: _, ...tier } = makeSubscriptionTier()
    const result = SubscriptionResponseSchema.safeParse({
      tiers: [tier],
    })
    expect(result.success).toBe(false)
  })

  it("rejects price with missing lookupKey", () => {
    const { lookupKey: _, ...price } = makeSubscriptionPrice()
    const response = {
      tiers: [makeSubscriptionTier({ prices: [price] })],
    }
    const result = SubscriptionResponseSchema.safeParse(response)
    expect(result.success).toBe(false)
  })

  it("rejects price with missing amount", () => {
    const { amount: _, ...price } = makeSubscriptionPrice()
    const response = {
      tiers: [makeSubscriptionTier({ prices: [price] })],
    }
    const result = SubscriptionResponseSchema.safeParse(response)
    expect(result.success).toBe(false)
  })

  it("rejects price with missing currency", () => {
    const { currency: _, ...price } = makeSubscriptionPrice()
    const response = {
      tiers: [makeSubscriptionTier({ prices: [price] })],
    }
    const result = SubscriptionResponseSchema.safeParse(response)
    expect(result.success).toBe(false)
  })

  it("rejects price with missing interval", () => {
    const { interval: _, ...price } = makeSubscriptionPrice()
    const response = {
      tiers: [makeSubscriptionTier({ prices: [price] })],
    }
    const result = SubscriptionResponseSchema.safeParse(response)
    expect(result.success).toBe(false)
  })

  it("rejects wrong type for amount (string instead of number)", () => {
    const price = makeSubscriptionPrice({ amount: "999" })
    const response = {
      tiers: [makeSubscriptionTier({ prices: [price] })],
    }
    const result = SubscriptionResponseSchema.safeParse(response)
    expect(result.success).toBe(false)
  })

  it("rejects wrong type for mostPopular (string instead of boolean)", () => {
    const response = {
      tiers: [makeSubscriptionTier({ mostPopular: "true" })],
    }
    const result = SubscriptionResponseSchema.safeParse(response)
    expect(result.success).toBe(false)
  })

  it("rejects wrong type for planTier (string instead of number)", () => {
    const response = {
      tiers: [makeSubscriptionTier({ planTier: "1" })],
    }
    const result = SubscriptionResponseSchema.safeParse(response)
    expect(result.success).toBe(false)
  })

  it("rejects null input", () => {
    const result = SubscriptionResponseSchema.safeParse(null)
    expect(result.success).toBe(false)
  })

  it("rejects undefined input", () => {
    const result = SubscriptionResponseSchema.safeParse(undefined)
    expect(result.success).toBe(false)
  })

  it("strips unknown properties from tiers", () => {
    const tier = { ...makeSubscriptionTier(), extraField: "extra" }
    const response = { tiers: [tier] }
    const result = SubscriptionResponseSchema.parse(response)
    expect("extraField" in result.tiers[0]).toBe(false)
  })

  it("strips unknown properties from prices", () => {
    const price = { ...makeSubscriptionPrice(), extraField: "extra" }
    const response = {
      tiers: [makeSubscriptionTier({ prices: [price] })],
    }
    const result = SubscriptionResponseSchema.parse(response)
    expect("extraField" in result.tiers[0].prices[0]).toBe(false)
  })

  it("accepts amount of 0", () => {
    const price = makeSubscriptionPrice({ amount: 0 })
    const response = {
      tiers: [makeSubscriptionTier({ prices: [price] })],
    }
    const result = SubscriptionResponseSchema.parse(response)
    expect(result.tiers[0].prices[0].amount).toBe(0)
  })

  it("accepts decimal amounts", () => {
    const price = makeSubscriptionPrice({ amount: 9.99 })
    const response = {
      tiers: [makeSubscriptionTier({ prices: [price] })],
    }
    const result = SubscriptionResponseSchema.parse(response)
    expect(result.tiers[0].prices[0].amount).toBe(9.99)
  })
})

// ============================================================================
// API Function Tests
// ============================================================================

describe("getSubscriptionTiers", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("returns the response from fetchDittoAPIOrThrow", async () => {
    const response = makeSubscriptionResponse()
    mockFetchDittoAPIOrThrow.mockResolvedValue(response)

    const result = await getSubscriptionTiers()
    expect(result).toEqual(response)
  })

  it("calls fetchDittoAPIOrThrow with correct URL", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSubscriptionResponse())

    await getSubscriptionTiers()

    expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledOnce()
    const [url] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(url).toBe("/api/v2/subscriptions")
  })

  it("passes SubscriptionResponseSchema as validation schema", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSubscriptionResponse())

    await getSubscriptionTiers()

    const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(schema).toBe(SubscriptionResponseSchema)
  })

  it("does not pass options (uses GET default)", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSubscriptionResponse())

    await getSubscriptionTiers()

    const args = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(args.length).toBe(2)
  })

  it("throws when fetchDittoAPIOrThrow throws", async () => {
    mockFetchDittoAPIOrThrow.mockRejectedValue(new Error("Network error"))

    await expect(getSubscriptionTiers()).rejects.toThrow("Network error")
  })

  it("throws on 401 error", async () => {
    mockFetchDittoAPIOrThrow.mockRejectedValue(new Error("User not logged in"))

    await expect(getSubscriptionTiers()).rejects.toThrow("User not logged in")
  })

  it("uses a string URL, not a function URL builder", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeSubscriptionResponse())

    await getSubscriptionTiers()

    const [url] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(typeof url).toBe("string")
  })
})

describe("refreshRevenueCatSubscription", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("parses account fields returned by RevenueCat reconciliation", () => {
    const result = RevenueCatRefreshResponseSchema.parse({
      active: false,
      balance: 0,
      billingProvider: "revenuecat",
      cancelAtPeriodEnd: false,
      testActive: true,
      testBalance: 5_000_000_000,
      testCurrentPeriodEnd: "2026-07-01T00:00:00Z",
      testPlanTier: 1,
      testSubscriptionStatus: "active",
    })

    expect(result.testActive).toBe(true)
    expect(result.testBalance).toBe(5_000_000_000)
    expect(result.testCurrentPeriodEnd).toBeInstanceOf(Date)
    expect(result.billingProvider).toBe("revenuecat")
  })

  it("posts to the RevenueCat refresh endpoint for the current user", async () => {
    const response = { refreshed: true }
    mockFetchDittoAPIOrThrow.mockResolvedValue(response)

    const result = await refreshRevenueCatSubscription()

    expect(result).toEqual(response)
    expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledOnce()
    const [url, schema, options] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(typeof url).toBe("function")
    expect((url as (userId: string) => string)("user-1")).toBe(
      "/api/v2/users/user-1/billing/revenuecat/refresh"
    )
    expect(schema).toBe(RevenueCatRefreshResponseSchema)
    expect(options).toEqual({ method: "POST" })
  })

  it("can request a sandbox purchase grant during purchase confirmation", async () => {
    const response = { refreshed: true }
    mockFetchDittoAPIOrThrow.mockResolvedValue(response)

    const result = await refreshRevenueCatSubscription({
      grantSandboxPurchase: true,
    })

    expect(result).toEqual(response)
    const [, schema, options] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(schema).toBe(RevenueCatRefreshResponseSchema)
    expect(options).toEqual({
      method: "POST",
      body: {
        grantSandboxPurchase: true,
      },
    })
  })
})
