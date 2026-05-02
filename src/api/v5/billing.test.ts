import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mockFetchDittoAPIOrThrow = vi.fn()

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (...args: unknown[]) =>
    mockFetchDittoAPIOrThrow(...args),
}))

import { BillingHistoryResponseSchema, listBillingHistory } from "./billing"

describe("v5 billing API", () => {
  beforeEach(() => {
    mockFetchDittoAPIOrThrow.mockReset()
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  it("calls the billing history endpoint with a limit", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue({ payments: [] })

    await listBillingHistory(30)

    expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledTimes(1)
    const [urlBuilder, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(urlBuilder("user-123")).toBe(
      "/api/v5/users/user-123/billing/history?limit=30"
    )
    expect(schema).toBe(BillingHistoryResponseSchema)
  })

  it("parses Dodo payment statuses", () => {
    const result = BillingHistoryResponseSchema.parse({
      payments: [
        {
          id: 1,
          paymentProvider: "dodo",
          providerPaymentId: "pay_123",
          status: "payment.cancelled",
          source: "auto_topup",
          productType: "ditto_credits",
          amountCents: 500,
          chargedAmountCents: 0,
          chargedCurrency: "usd",
          createdAt: "2026-05-02T12:00:00Z",
          updatedAt: "2026-05-02T12:01:00Z",
        },
      ],
    })

    expect(result.payments[0].createdAt).toBeInstanceOf(Date)
    expect(result.payments[0].status).toBe("payment.cancelled")
    expect(result.payments[0].errorMessage).toBe("")
  })
})
