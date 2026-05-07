import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mockFetchDittoAPIOrThrow = vi.fn()

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (...args: unknown[]) =>
    mockFetchDittoAPIOrThrow(...args),
}))

vi.mock("@/lib/fetch", () => ({
  fetchWithDittoHeaders: vi.fn(),
}))

vi.mock("@/lib/firebase", () => ({
  auth: {
    currentUser: null,
    onAuthStateChanged: vi.fn(),
  },
}))

import {
  BillingHistoryResponseSchema,
  BillingUsageSummarySchema,
  CheckoutSessionResponseSchema,
  createBillingPortalSession,
  createSubscriptionCheckoutSession,
  currentBillingPortalReturnURL,
  currentBillingRedirects,
  listBillingHistory,
  parseGoDate,
} from "./billing"

describe("v5 billing API", () => {
  beforeEach(() => {
    mockFetchDittoAPIOrThrow.mockReset()
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        location: {
          origin: "http://localhost:3000",
        },
      },
    })
  })

  afterEach(() => {
    vi.clearAllMocks()
    Reflect.deleteProperty(globalThis, "window")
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

  it("passes current-origin redirect URLs when creating subscription checkout sessions", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue({
      provider: "dodo",
      checkoutUrl: "https://checkout.dodopayments.com/chk_123",
      sessionId: "chk_123",
    })

    await createSubscriptionCheckoutSession()

    expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledTimes(1)
    const [urlBuilder, schema, options] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(urlBuilder("user-123")).toBe(
      "/api/v5/users/user-123/billing/checkout-session"
    )
    expect(schema).toBe(CheckoutSessionResponseSchema)
    expect(options.body).toEqual({
      plan: "usage",
      source: "subscription",
      returnUrl:
        "http://localhost:3000/?openModal=settings&openTab=account&payAsYouGoSuccess=true",
      cancelUrl:
        "http://localhost:3000/?openModal=settings&openTab=account&payAsYouGoCanceled=true",
    })
  })

  it("builds billing redirects from the current browser origin", () => {
    expect(currentBillingRedirects()).toEqual({
      returnUrl:
        "http://localhost:3000/?openModal=settings&openTab=account&topupSuccess=true",
      cancelUrl:
        "http://localhost:3000/?openModal=settings&openTab=account&topupCanceled=true",
    })
  })

  it("builds pay as you go setup redirects separately from credit top-ups", () => {
    expect(currentBillingRedirects("subscription")).toEqual({
      returnUrl:
        "http://localhost:3000/?openModal=settings&openTab=account&payAsYouGoSuccess=true",
      cancelUrl:
        "http://localhost:3000/?openModal=settings&openTab=account&payAsYouGoCanceled=true",
    })
  })

  it("passes current-origin return URL when creating portal sessions", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue({
      url: "https://billing.dodopayments.com/portal/session",
    })

    await createBillingPortalSession()

    expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledTimes(1)
    const [urlBuilder, _schema, options] =
      mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(urlBuilder("user-123")).toBe(
      "/api/v5/users/user-123/billing/portal-session"
    )
    expect(options.body).toEqual({
      returnUrl:
        "http://localhost:3000/?openModal=settings&openTab=account&portalReturn=true",
      target: "overview",
    })
  })

  it("passes requested portal target", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue({
      url: "https://billing.dodopayments.com/portal/session/subscriptions/sub_123",
    })

    await createBillingPortalSession("subscription")

    const [_urlBuilder, _schema, options] =
      mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(options.body).toEqual({
      returnUrl:
        "http://localhost:3000/?openModal=settings&openTab=account&portalReturn=true",
      target: "subscription",
    })
  })

  it("builds portal return URL from the current browser origin", () => {
    expect(currentBillingPortalReturnURL()).toBe(
      "http://localhost:3000/?openModal=settings&openTab=account&portalReturn=true"
    )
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

  it("parses billing usage summaries from the auth-scoped endpoint", () => {
    const result = BillingUsageSummarySchema.parse({
      periodStart: "2026-05-01T00:00:00Z",
      periodEnd: "2026-06-01T00:00:00Z",
      totalReceiptCount: 2,
      totalDittoTokenCost: 123456,
      totalUsageUnits: 1.25,
      estimatedCostCents: 0.123456,
      estimatedMeterCents: 125,
      dimensions: [
        {
          dimension: "chat",
          meterName: "Chat usage",
          eventName: "ditto.chat",
          receiptCount: 2,
          dittoTokenCost: 123456,
          usageUnits: 1.25,
          estimatedCostCents: 0.123456,
          estimatedMeterCents: 125,
          firstReceiptAt: "2026-05-02T12:00:00Z",
          lastReceiptAt: "2026-05-02T12:05:00Z",
        },
      ],
    })

    expect(result.estimatedMeterCents).toBe(125)
    expect(result.dimensions[0].meterName).toBe("Chat usage")
  })

  it("parses Go RFC3339 dates from API or persisted query data", () => {
    const fromAPI = parseGoDate("2026-05-02T19:22:19Z")
    const fromQueryPersistence = parseGoDate(fromAPI.toISOString())

    expect(fromAPI).toBeInstanceOf(Date)
    expect(fromAPI.toISOString()).toBe("2026-05-02T19:22:19.000Z")
    expect(fromQueryPersistence.toISOString()).toBe("2026-05-02T19:22:19.000Z")
  })
})
