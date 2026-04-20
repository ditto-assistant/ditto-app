import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mockFetchDittoAPIOrThrow = vi.fn()
const mockFetchDittoAPI = vi.fn()

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: (...args: unknown[]) => mockFetchDittoAPI(...args),
  fetchDittoAPIOrThrow: (...args: unknown[]) =>
    mockFetchDittoAPIOrThrow(...args),
}))

import { updateUserBilling } from "./updateUserBilling"

describe("updateUserBilling", () => {
  beforeEach(() => {
    mockFetchDittoAPIOrThrow.mockReset()
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  it("calls the billing endpoint with a PATCH payload", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue({ ok: true })

    await updateUserBilling({
      autoTopupEnabled: true,
      autoTopupAmountCents: 1000,
      autoTopupThresholdCents: 200,
      autoTopupMonthlyBudgetCents: 5000,
    })

    expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledTimes(1)
    const [urlBuilder, _schema, options] =
      mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(urlBuilder("user-123")).toBe("/api/v2/users/user-123/billing")
    expect(options).toEqual({
      method: "PATCH",
      body: {
        autoTopupEnabled: true,
        autoTopupAmountCents: 1000,
        autoTopupThresholdCents: 200,
        autoTopupMonthlyBudgetCents: 5000,
      },
    })
  })
})
