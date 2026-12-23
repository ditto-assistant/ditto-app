import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
const fetch = vi.hoisted(() => vi.fn())
const platform = vi.hoisted(() => ({ native: false }))
vi.mock("@/lib/platform", () => ({ isNativePlatform: () => platform.native }))
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPIOrThrow: fetch }))
import {
  DEFAULT_TOKEN_TOPUP_USD,
  estimateCreditCheckoutTotalCents,
  estimateCreditProcessingFeeCents,
  estimateTokenTopUpTokens,
  MAX_TOKEN_TOPUP_USD,
  MIN_TOKEN_TOPUP_USD,
  setupCreditFunding,
  startTokenCheckout,
} from "./buyTokens"
describe("face-value web credit funding", () => {
  const assign = vi.fn()
  beforeEach(() => {
    platform.native = false
    fetch
      .mockReset()
      .mockResolvedValue({ url: "https://checkout.stripe.com/test" })
    assign.mockReset()
    Object.defineProperty(window, "location", {
      value: { origin: "https://app.example.com", assign },
      writable: true,
    })
  })
  afterEach(() => vi.unstubAllEnvs())
  it("requests an authoritative checkout and leaves only for the returned URL", async () => {
    expect(DEFAULT_TOKEN_TOPUP_USD).toBe(5)
    await expect(startTokenCheckout()).resolves.toBe(true)
    expect(fetch.mock.calls[0]?.[0]("user/1")).toBe(
      "/api/v5/users/user%2F1/billing/credit-checkout"
    )
    expect(fetch.mock.calls[0]?.[2]).toEqual({
      method: "POST",
      body: {
        amountCents: 500,
        returnUrl: "https://app.example.com/settings/usage?tokenSuccess=true",
      },
    })
    expect(assign).toHaveBeenCalledWith("https://checkout.stripe.com/test")
  })
  it.each([0, 4, 10.5])(
    "rejects invalid amount %s before authentication or checkout",
    async (amount) => {
      await expect(startTokenCheckout(amount)).rejects.toThrow("at least $5")
      expect(fetch).not.toHaveBeenCalled()
      expect(assign).not.toHaveBeenCalled()
    }
  )
  it.each([MAX_TOKEN_TOPUP_USD + 1, Number.MAX_SAFE_INTEGER])(
    "rejects amount %s above the maximum before cent conversion or checkout",
    async (amount) => {
      await expect(startTokenCheckout(amount)).rejects.toThrow(
        "at most $999,999"
      )
      expect(() => estimateCreditProcessingFeeCents(amount)).toThrow(
        "at most $999,999"
      )
      expect(fetch).not.toHaveBeenCalled()
      expect(assign).not.toHaveBeenCalled()
    }
  )
  it("propagates billing preparation failures without navigating or granting credits", async () => {
    const error = { payload: { code: "billing_details_required" } }
    fetch.mockRejectedValue(error)
    await expect(startTokenCheckout(50)).rejects.toBe(error)
    expect(assign).not.toHaveBeenCalled()
  })
  it("binds org credit checkout to the authorized org endpoint and a human-selected amount", async () => {
    await startTokenCheckout(37, "company/1")
    expect(fetch.mock.calls[0]?.[0]).toBe(
      "/api/v5/companies/company%2F1/billing/credit-checkout"
    )
    expect(fetch.mock.calls[0]?.[2].body.amountCents).toBe(3700)
    expect(assign).toHaveBeenCalledExactlyOnceWith(
      "https://checkout.stripe.com/test"
    )
  })
  it("prepares billing details without any automatic-payment consent or enablement", async () => {
    await setupCreditFunding("company/1")
    expect(fetch.mock.calls[0]?.[0]).toBe(
      "/api/v5/companies/company%2F1/billing/funding/setup"
    )
    expect(fetch.mock.calls[0]?.[2]).toEqual({
      method: "POST",
      body: { returnUrl: "https://app.example.com/settings/usage" },
    })
  })
  it("rejects the web helper on native before payment preparation or navigation", async () => {
    platform.native = true
    await expect(startTokenCheckout()).rejects.toThrow("native credit funding")
    expect(fetch).not.toHaveBeenCalled()
    expect(assign).not.toHaveBeenCalled()
  })
  it("uses face value without a bonus and matches backend Stripe processing fees", () => {
    expect(MIN_TOKEN_TOPUP_USD).toBe(5)
    expect(() => estimateTokenTopUpTokens(4)).toThrow()
    expect(() => estimateCreditProcessingFeeCents(4)).toThrow()
    for (const [usd, feeCents] of [
      [5, 98],
      [10, 113],
      [25, 158],
      [50, 232],
      [100, 382],
      [999_999, 2_986_692],
    ] as const) {
      expect(estimateTokenTopUpTokens(usd)).toBe(usd * 1000000000)
      expect(estimateCreditProcessingFeeCents(usd)).toBe(feeCents)
      expect(estimateCreditCheckoutTotalCents(usd)).toBe(usd * 100 + feeCents)
    }
  })
  it.each([10, 25])(
    "opens the demo handoff for $%s without payment or network mutation",
    async (amount) => {
      vi.stubEnv("VITE_SIMULATOR", "true")
      await expect(startTokenCheckout(amount)).resolves.toBe(false)
      expect(fetch).not.toHaveBeenCalled()
      expect(assign).not.toHaveBeenCalled()
    }
  )
  it("keeps native funding unavailable even in the simulator", async () => {
    platform.native = true
    vi.stubEnv("VITE_SIMULATOR", "true")
    await expect(startTokenCheckout(10)).rejects.toThrow(
      "native credit funding"
    )
    expect(fetch).not.toHaveBeenCalled()
    expect(assign).not.toHaveBeenCalled()
  })
})
