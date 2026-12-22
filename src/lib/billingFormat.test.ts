import { describe, expect, it } from "vitest"
import {
  formatCreditAmount,
  formatCredits,
  formatDollarBalance,
  formatSubscriptionStatus,
  formatTimeUntilReset,
  formatTokenBalance,
  formatWeeklyLimitSummary,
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

describe("formatCredits", () => {
  it("formats credit amounts without trailing zeros or dollar conversion", () => {
    expect(formatCreditAmount(0)).toBe("0")
    expect(formatCreditAmount(undefined)).toBe("0")
    expect(formatCreditAmount(Number.NaN)).toBe("0")
    expect(formatCreditAmount(500_000_000)).toBe("500M")
    expect(formatCreditAmount(2_500_000_000)).toBe("2.5B")
    expect(formatCreditAmount(5_000_000_000)).toBe("5B")
    expect(formatCreditAmount(60_000_000_000)).toBe("60B")
    expect(formatCreditAmount(1_250_000_000_000)).toBe("1.25T")
    // Values just below a suffix boundary promote cleanly instead of "1,000K"/"1,000M"/"1,000B".
    expect(formatCreditAmount(999_999)).toBe("1M")
    expect(formatCreditAmount(999_999_999)).toBe("1B")
    expect(formatCreditAmount(999_999_999_999)).toBe("1T")
    expect(formatCredits(0)).toBe("0 credits")
    expect(formatCredits(60_000_000_000)).toBe("60B credits")
    expect(formatCredits(3_860_000_000)).toBe("3.86B credits")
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

describe("formatWeeklyLimitSummary", () => {
  it("renders weekly credit limit with reset day", () => {
    expect(formatWeeklyLimitSummary(15_000_000_000)).toBe(
      "15B credits this week, resets Monday"
    )
    expect(formatWeeklyLimitSummary(2_500_000_000, "Monday")).toBe(
      "2.5B credits this week, resets Monday"
    )
  })
})

describe("formatTimeUntilReset", () => {
  it("formats countdown cleanly across days, hours and minutes", () => {
    const now = new Date("2026-12-23T12:00:00Z")
    expect(formatTimeUntilReset("2026-12-28T00:00:00Z", now)).toBe("4d 12h")
    expect(formatTimeUntilReset("2026-12-23T17:20:00Z", now)).toBe("5h 20m")
    expect(formatTimeUntilReset("2026-12-23T12:18:00Z", now)).toBe("18m")
    expect(formatTimeUntilReset("2026-12-23T12:00:20Z", now)).toBe("<1m")
    expect(formatTimeUntilReset("2026-12-23T12:00:00Z", now)).toBe("")
    expect(formatTimeUntilReset("2026-12-22T00:00:00Z", now)).toBe("")
    expect(formatTimeUntilReset("invalid", now)).toBe("")
  })
})
