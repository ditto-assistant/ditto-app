import { describe, expect, it, vi } from "vitest"
import {
  previewResourceCheckout,
  ResourceCheckoutPreviewSchema,
  startResourceCheckout,
} from "./resourceSubscriptions"

const mocks = vi.hoisted(() => ({ request: vi.fn(), native: false }))
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPIOrThrow: mocks.request }))
vi.mock("@/lib/platform", () => ({ isNativePlatform: () => mocks.native }))

const ready = {
  payerScope: "personal",
  payerId: "me",
  ready: true,
  planVersion: "2026_10_actual_usage_v5",
  planKey: "pro",
  paidSeats: 4,
  interval: "month",
  amountCents: 9700,
  currency: "usd",
}

describe("noncharging subscription readiness", () => {
  it.each([undefined, "org/one"])(
    "uses the current subscription scope (%s)",
    (companyId) => {
      previewResourceCheckout("pro", 4, companyId, "month", ready.planVersion)
      const [scope, schema, options] = mocks.request.mock.lastCall!
      expect(typeof scope === "function" ? scope("me") : scope).toBe(
        companyId
          ? "/api/v5/companies/org%2Fone/billing/subscription/checkout/preview"
          : "/api/v5/users/me/billing/subscription/checkout/preview"
      )
      expect(schema).toBe(ResourceCheckoutPreviewSchema)
      expect(options).toEqual({
        method: "POST",
        body: {
          planKey: "pro",
          paidSeats: 4,
          interval: "month",
          planVersion: ready.planVersion,
          returnUrl: `${window.location.origin}/settings/usage`,
        },
      })
    }
  )
  it("never sends a native bundle origin as the Stripe return URL", () => {
    mocks.native = true
    mocks.request.mockClear()
    try {
      expect(() => startResourceCheckout("pro", 4)).toThrow(
        "Manage subscriptions on the web"
      )
      expect(() =>
        previewResourceCheckout("pro", 4, undefined, "month", ready.planVersion)
      ).toThrow("Manage subscriptions on the web")
      expect(mocks.request).not.toHaveBeenCalled()
    } finally {
      mocks.native = false
    }
    startResourceCheckout("pro", 4)
    expect(mocks.request.mock.lastCall![2].body.returnUrl).toBe(
      `${window.location.origin}/settings/usage`
    )
  })
  it.each([
    { ready: false },
    { payerId: "" },
    { payerScope: "unknown" },
    { paidSeats: 0 },
    { currency: "eur" },
    { amountCents: -1 },
    { interval: "" },
  ])("rejects an invalid readiness result %j", (invalid) => {
    expect(
      ResourceCheckoutPreviewSchema.safeParse({ ...ready, ...invalid }).success
    ).toBe(false)
  })
})
