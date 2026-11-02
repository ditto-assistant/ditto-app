import { describe, expect, it } from "vitest"
import {
  formatSubscriptionTokenGrant,
  subscriptionTokenGrantForTier,
} from "./subscriptionTokenGrants"

describe("subscriptionTokenGrants", () => {
  it("returns monthly token grants by plan tier", () => {
    expect(subscriptionTokenGrantForTier(1, "monthly")).toBe(5_000_000_000)
    expect(subscriptionTokenGrantForTier(2, "monthly")).toBe(10_000_000_000)
    expect(subscriptionTokenGrantForTier(3, "monthly")).toBe(20_000_000_000)
  })

  it("multiplies yearly plans by ten", () => {
    expect(subscriptionTokenGrantForTier(1, "yearly")).toBe(50_000_000_000)
    expect(subscriptionTokenGrantForTier(2, "yearly")).toBe(100_000_000_000)
    expect(subscriptionTokenGrantForTier(3, "yearly")).toBe(200_000_000_000)
  })

  it("does not display grants for unknown tiers or custom periods", () => {
    expect(subscriptionTokenGrantForTier(4, "monthly")).toBeNull()
    expect(subscriptionTokenGrantForTier(1, "other")).toBeNull()
  })

  it("formats token grants for subscription cards", () => {
    expect(formatSubscriptionTokenGrant(1, "monthly")).toBe("5.000B credits")
    expect(formatSubscriptionTokenGrant(3, "yearly")).toBe("200.000B credits")
  })
})
