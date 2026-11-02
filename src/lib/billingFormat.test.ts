import { describe, expect, it } from "vitest"
import {
  formatDollarBalance,
  formatSubscriptionStatus,
  formatTokenBalance,
} from "./billingFormat"

describe("formatTokenBalance", () => {
  it("formats raw token balances with compact suffixes and three decimals", () => {
    expect(formatTokenBalance(0)).toBe("0.000 credits")
    expect(formatTokenBalance(999)).toBe("999.000 credits")
    expect(formatTokenBalance(1_000)).toBe("1.000K credits")
    expect(formatTokenBalance(2_500_000)).toBe("2.500M credits")
    expect(formatTokenBalance(5_000_000_000)).toBe("5.000B credits")
    expect(formatTokenBalance(1_250_000_000_000)).toBe("1.250T credits")
  })
})

describe("formatDollarBalance", () => {
  it("formats raw token balances as dollar-equivalent balances", () => {
    expect(formatDollarBalance(5_000_000_000)).toBe("$5.00")
  })
})

describe("formatSubscriptionStatus", () => {
  it("humanizes subscription status values", () => {
    expect(formatSubscriptionStatus("past_due")).toBe("Past Due")
  })
})
