import { describe, expect, it } from "vitest"
import { ResourceSubscriptionSchema } from "./resourceSubscriptions"

// The hosted no-contract response that prevented a fresh Free account from
// reaching either Flex activation or its first subscription checkout.
const free = {
  periodStart: "2026-10-06T12:02:47.452465+02:00",
  periodEnd: "2026-10-06T12:02:47.452465+02:00",
  pendingChange: null,
  billingModel: "",
  planVersion: "",
  planKey: "free",
  status: "none",
  price: { currency: "usd", interval: "month", amountCents: 0 },
  assignedMemberUIDs: [],
  includedSeats: 0,
  paidSeats: 0,
  assignedSeats: 0,
  available: true,
  legacy: false,
  testOnlyEconomics: true,
}

describe("subscription contract compatibility", () => {
  it("rejects missing prices at the API boundary and accepts explicit price unavailability", () => {
    const { price: _, ...missingPrice } = free
    expect(ResourceSubscriptionSchema.safeParse(missingPrice).success).toBe(
      false
    )
    expect(
      ResourceSubscriptionSchema.safeParse({
        ...free,
        price: { available: false, amountCents: 0, currency: "", interval: "" },
      }).success
    ).toBe(true)
  })
  it("keeps the subscription when the API reports an unknown native store", () => {
    expect(
      ResourceSubscriptionSchema.parse({ ...free, nativeStore: "google_play" })
        .nativeStore
    ).toBe("google_play")
    const unknownStore = ResourceSubscriptionSchema.safeParse({
      ...free,
      nativeStore: "amazon_appstore",
    })
    expect(unknownStore.success).toBe(true)
    expect(unknownStore.data?.nativeStore).toBeUndefined()
    expect(unknownStore.data?.planKey).toBe(free.planKey)
  })

  it("accepts a Free account before its first paid contract", () => {
    expect(ResourceSubscriptionSchema.parse(free)).toMatchObject({
      billingModel: undefined,
      planKey: "free",
      status: "none",
      available: true,
    })
    const { billingModel: _, ...omitted } = free
    expect(
      ResourceSubscriptionSchema.parse(omitted).billingModel
    ).toBeUndefined()
  })

  it("retains the flexible model and rejects retired or unknown models", () => {
    expect(
      ResourceSubscriptionSchema.parse({
        ...free,
        billingModel: "flexible_credits",
      }).billingModel
    ).toBe("flexible_credits")
    for (const billingModel of ["resource_buckets", "unknown"])
      expect(
        ResourceSubscriptionSchema.safeParse({ ...free, billingModel }).success
      ).toBe(false)
    expect(
      ResourceSubscriptionSchema.safeParse({ ...free, billingModel: null })
        .success
    ).toBe(false)
  })

  it("preserves unavailable and legacy state instead of enabling a purchase", () => {
    const legacy = ResourceSubscriptionSchema.parse({
      ...free,
      available: false,
      legacy: true,
      planKey: "legacy",
      status: "native_legacy",
    })
    expect(legacy.available).toBe(false)
    expect(legacy.legacy).toBe(true)
    expect(legacy.status).toBe("native_legacy")
  })
})
