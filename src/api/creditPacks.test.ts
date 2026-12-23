import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  CreditPacksResponseSchema,
  getCreditPacks,
  refreshRevenueCatCreditPurchase,
  RevenueCatCreditPurchaseRefreshResponseSchema,
} from "./creditPacks"

const mockFetchDittoAPIOrThrow = vi.fn()

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (...args: unknown[]) =>
    mockFetchDittoAPIOrThrow(...args),
}))

describe("CreditPacksResponseSchema", () => {
  it("parses backend-driven credit packs", () => {
    const result = CreditPacksResponseSchema.parse({
      packs: [
        {
          id: "credits_10",
          revenueCatProductId: "ditto_credits_10",
          tokens: 10_000_000_000,
          label: "$10 credit pack",
        },
      ],
    })

    expect(result.packs[0]).toEqual({
      id: "credits_10",
      revenueCatProductId: "ditto_credits_10",
      tokens: 10_000_000_000,
      label: "$10 credit pack",
      sortOrder: 0,
    })
  })

  it("rejects packs without a RevenueCat product id", () => {
    const result = CreditPacksResponseSchema.safeParse({
      packs: [{ id: "credits_10", tokens: 10_000_000_000, label: "$10" }],
    })

    expect(result.success).toBe(false)
  })
})

describe("RevenueCatCreditPurchaseRefreshResponseSchema", () => {
  it("parses an idempotent credit refresh response", () => {
    const result = RevenueCatCreditPurchaseRefreshResponseSchema.parse({
      alreadyProcessed: true,
      balance: 10_000_000_000,
      testBalance: 5_000_000_000,
      creditedTokens: 10_000_000_000,
      transactionIdentifier: "txn_1",
    })

    expect(result.alreadyProcessed).toBe(true)
    expect(result.balance).toBe(10_000_000_000)
    expect(result.testBalance).toBe(5_000_000_000)
  })
})

describe("credit pack API", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("fetches available credit packs", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValueOnce({ packs: [] })

    await getCreditPacks()

    expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledWith(
      "/api/v2/billing/credit-packs",
      CreditPacksResponseSchema
    )
  })

  it("posts RevenueCat credit purchase transactions for reconciliation", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValueOnce({ balance: 10 })

    await refreshRevenueCatCreditPurchase({
      productIdentifier: "ditto_credits_10",
      transactionIdentifier: "txn_1",
      purchaseDate: "2026-07-06T12:00:00Z",
    })

    expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledWith(
      expect.any(Function),
      RevenueCatCreditPurchaseRefreshResponseSchema,
      {
        method: "POST",
        body: {
          productIdentifier: "ditto_credits_10",
          transactionIdentifier: "txn_1",
          purchaseDate: "2026-07-06T12:00:00Z",
        },
      }
    )

    const urlFactory = mockFetchDittoAPIOrThrow.mock.calls[0]![0] as (
      userId: string
    ) => string
    expect(urlFactory("user-1")).toBe(
      "/api/v2/users/user-1/billing/revenuecat/credit-purchase/refresh"
    )
  })
})
