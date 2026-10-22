import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
const fetch = vi.hoisted(() => vi.fn())
const platform = vi.hoisted(() => ({ native: false }))
vi.mock("@/lib/platform", () => ({ isNativePlatform: () => platform.native }))
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPIOrThrow: fetch }))
import {
  DEFAULT_TOKEN_TOPUP_USD,
  estimateTokenTopUpTokens,
  MIN_TOKEN_TOPUP_USD,
  startTokenCheckout,
  setupCreditFunding,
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
    expect(DEFAULT_TOKEN_TOPUP_USD).toBe(25)
    await expect(startTokenCheckout()).resolves.toBe(true)
    expect(fetch.mock.calls[0]?.[0]("user/1")).toBe(
      "/api/v5/users/user%2F1/billing/credit-checkout"
    )
    expect(fetch.mock.calls[0]?.[2]).toEqual({
      method: "POST",
      body: {
        amountCents: 2500,
        returnUrl: "https://app.example.com/settings/usage?tokenSuccess=true",
      },
    })
    expect(assign).toHaveBeenCalledWith("https://checkout.stripe.com/test")
  })
  it.each([24, 10.5])(
    "rejects invalid amount %s before authentication or checkout",
    async (amount) => {
      await expect(startTokenCheckout(amount)).rejects.toThrow("at least $25")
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
  it("uses face value without a bonus", () => {
    expect(MIN_TOKEN_TOPUP_USD).toBe(25)
    expect(() => estimateTokenTopUpTokens(10)).toThrow()
    for (const usd of [25, 37, 50, 100])
      expect(estimateTokenTopUpTokens(usd)).toBe(usd * 1000000000)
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
