import { beforeEach, describe, expect, it, vi } from "vitest"
const fetch = vi.hoisted(() => vi.fn())
const platform = vi.hoisted(() => ({ native: false }))
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPIOrThrow: fetch }))
vi.mock("@/lib/platform", () => ({ isNativePlatform: () => platform.native }))
import {
  getPayg,
  PaygQuoteSchema,
  paygRefill,
  paygRefillConsent,
  previewPaygDeposit,
  startPaygCheckout,
} from "./payg"

describe("settled PAYG deposit and immutable quote", () => {
  beforeEach(() => fetch.mockReset())
  it("reads activation separately from a recurring subscription", async () => {
    await getPayg()
    expect(fetch.mock.calls[0]?.[0]("user/1")).toBe(
      "/api/v5/users/user%2F1/billing/payg"
    )
    const schema = fetch.mock.calls[0]?.[1]
    expect(
      schema.parse({
        purchaseType: "deposit",
        depositAmountCents: 500,
        activated: false,
        creditUnits: 0,
        available: true,
      }).activated
    ).toBe(false)
  })
  it("previews current funding costs without supplying a model-defined grant or amount", async () => {
    await previewPaygDeposit()
    expect(fetch.mock.calls[0]?.[0]("user/1")).toBe(
      "/api/v5/users/user%2F1/billing/payg/preview"
    )
    expect(fetch.mock.calls[0]?.[2]).toEqual({ method: "POST", body: {} })
  })
  it("sends only the displayed quote identity and local return URL to checkout", async () => {
    await startPaygCheckout("quote-displayed-to-user")
    expect(fetch.mock.calls[0]?.[0]("user/1")).toBe(
      "/api/v5/users/user%2F1/billing/payg/checkout"
    )
    expect(fetch.mock.calls[0]?.[2]).toEqual({
      method: "POST",
      body: {
        quoteId: "quote-displayed-to-user",
        returnUrl: `${window.location.origin}/settings/usage`,
      },
    })
  })
  it("never sends a native bundle origin as the Flex deposit return URL", () => {
    platform.native = true
    try {
      expect(() => startPaygCheckout("quote-displayed-to-user")).toThrow(
        "on the web"
      )
      expect(fetch).not.toHaveBeenCalled()
    } finally {
      platform.native = false
    }
    startPaygCheckout("quote-displayed-to-user")
    const returnUrl: string = fetch.mock.lastCall![2].body.returnUrl
    expect(returnUrl).toBe(`${window.location.origin}/settings/usage`)
    expect(returnUrl).toMatch(/^https?:\/\//)
  })
  it("sends the exact accepted automatic-refill terms with the displayed quote", async () => {
    const terms = {
      consent: true as const,
      amountCents: 2500,
      thresholdCents: 200,
      monthlyBudgetCents: 7500,
    }
    await startPaygCheckout("displayed-quote", terms)
    expect(fetch.mock.lastCall![2].body).toEqual({
      quoteId: "displayed-quote",
      returnUrl: `${window.location.origin}/settings/usage`,
      autoTopup: terms,
    })
  })
  it("offers $5 refills with the quoted fee only when the server reports them", () => {
    const quote = {
      quoteId: "q",
      currency: "usd",
      expiresAt: "2026-12-27T23:00:00Z",
      depositAmountCents: 500,
      grossCents: 500,
      feeReserveCents: 0,
      creditUnits: 5000000000,
      minimumAutoTopupBudgetCents: 3250,
    }
    const before = paygRefill(PaygQuoteSchema.parse(quote))
    expect(before).toEqual({
      amountCents: 2500,
      feeCents: 0,
      thresholdCents: 200,
      minimumBudgetCents: 3250,
    })
    expect(paygRefillConsent(before, 5000)).toEqual({
      consent: true,
      amountCents: 2500,
      thresholdCents: 200,
      monthlyBudgetCents: 5000,
    })
    const after = paygRefill(
      PaygQuoteSchema.parse({
        ...quote,
        minimumAutoTopupAmountCents: 500,
        autoTopupProcessingFeeCents: 98,
        minimumAutoTopupBudgetWithFeeCents: 778,
      })
    )
    expect(after).toEqual({
      amountCents: 500,
      feeCents: 98,
      thresholdCents: 200,
      minimumBudgetCents: 778,
    })
    expect(paygRefillConsent(after, 5000)).toEqual({
      consent: true,
      amountCents: 500,
      thresholdCents: 200,
      monthlyBudgetCents: 5000,
      acceptProcessingFee: true,
    })
  })
  it("accepts a full $5 grant with no collection-fee deduction", () => {
    const quote = PaygQuoteSchema.parse({
      quoteId: "face-value-quote",
      currency: "usd",
      expiresAt: "2026-10-27T23:00:00Z",
      depositAmountCents: 500,
      grossCents: 500,
      feeReserveCents: 0,
      creditUnits: 5000000000,
      taxCalculatedAtCheckout: true,
    })
    expect(quote.creditUnits).toBe(5000000000)
    expect(quote.feeReserveCents).toBe(0)
  })
  it("retains the exact grant from an already-issued historical quote", () => {
    const quote = {
      quoteId: "q1",
      currency: "usd",
      expiresAt: "2026-10-05T23:00:00Z",
      depositAmountCents: 500,
      grossCents: 500,
      feeReserveCents: 114,
      creditUnits: 3860000000,
    }
    expect(PaygQuoteSchema.parse(quote).creditUnits).toBe(3860000000)
    const offsetQuote = PaygQuoteSchema.parse({
      ...quote,
      expiresAt: "2026-10-06T13:30:20.492079+02:00",
    })
    expect(Date.parse(offsetQuote.expiresAt)).toBe(
      Date.parse("2026-10-06T11:30:20.492079Z")
    )
    expect(
      PaygQuoteSchema.parse({
        ...quote,
        expiresAt: "2026-10-08T18:43:00+00:00",
      }).expiresAt
    ).toBe("2026-10-08T18:43:00+00:00")
    expect(
      PaygQuoteSchema.safeParse({ ...quote, creditUnits: -1 }).success
    ).toBe(false)
    expect(
      PaygQuoteSchema.safeParse({ ...quote, expiresAt: "unknown" }).success
    ).toBe(false)
    expect(
      PaygQuoteSchema.safeParse({
        ...quote,
        expiresAt: "2026-10-06T13:30:20",
      }).success
    ).toBe(false)
  })
})
