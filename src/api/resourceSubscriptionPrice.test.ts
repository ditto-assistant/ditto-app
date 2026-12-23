import { describe, expect, it } from "vitest"
import { ResourceSubscriptionSchema } from "./resourceSubscriptions"
import { subscriptionFixture } from "@/components/modals/Settings/resourceBilling.test.fixtures"

describe("current subscription price availability", () => {
  it("accepts explicit unknown prices without assigning a made-up interval", () => {
    const price = {
      available: false,
      amountCents: 0,
      currency: "",
      interval: "",
    } as const
    expect(
      ResourceSubscriptionSchema.parse(subscriptionFixture({ price })).price
    ).toEqual(price)
  })
  it("preserves older known-price responses and rejects an unknown interval without the flag", () => {
    expect(
      ResourceSubscriptionSchema.parse(subscriptionFixture()).price.interval
    ).toBe("month")
    expect(
      ResourceSubscriptionSchema.safeParse(
        subscriptionFixture({
          price: { amountCents: 0, currency: "", interval: "" },
        })
      ).success
    ).toBe(false)
  })
})
