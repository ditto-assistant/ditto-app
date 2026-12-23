import { describe, expect, it } from "vitest"
import {
  DEFAULT_DAILY_SPEND_TOKENS,
  MAX_DAILY_SPEND_TOKENS,
  spendingConsentFields,
} from "./oauthSpendingConsent"

describe("OAuth spending consent", () => {
  it("requires explicit opt-in and preserves requested sign-in scopes", () => {
    expect(spendingConsentFields("openid profile credits:spend")).toEqual({
      scope: "openid profile",
    })
  })
  it("declines a spending-only request without triggering legacy memory defaults", () => {
    expect(spendingConsentFields("credits:spend")).toEqual({ scope: "openid" })
  })
  it("sends the chosen daily cap only when spending was requested and approved", () => {
    expect(spendingConsentFields("openid credits:spend", true)).toEqual({
      scope: "openid credits:spend",
      spend_limit_tokens: DEFAULT_DAILY_SPEND_TOKENS,
    })
    expect(spendingConsentFields("openid", true)).toEqual({ scope: "openid" })
    expect(spendingConsentFields(undefined, true)).toEqual({ scope: undefined })
  })
  it("does not remove independent memory permissions when spending is declined", () => {
    expect(
      spendingConsentFields("memory:read credits:spend memory:write", false)
    ).toEqual({ scope: "memory:read memory:write" })
  })
  it.each([0, -1, 0.5, NaN, Infinity, MAX_DAILY_SPEND_TOKENS + 1])(
    "rejects invalid daily cap %s",
    (cap) => {
      expect(spendingConsentFields("credits:spend", true, cap)).toBeNull()
    }
  )
})
