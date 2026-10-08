import { describe, expect, it } from "vitest"
import { SpaceAddonQuoteSchema } from "./resourceSubscriptions"
const quote = {
  quoteId: "quote",
  quantity: 1,
  amountDueCents: 100,
  monthlyAmountCents: 100,
  currency: "usd",
  effectiveAt: "2026-10-08T00:00:00Z",
}
describe("space quote expiry", () => {
  it.each(["2026-10-08T01:00:00Z", "2026-10-08T01:00:00+02:00"])(
    "accepts an absolute expiry %s",
    (expiresAt) => {
      expect(
        SpaceAddonQuoteSchema.safeParse({ ...quote, expiresAt }).success
      ).toBe(true)
    }
  )
  it.each(["", "not-a-date", "2026-10-08", "2026-10-08T01:00:00"])(
    "rejects an unusable expiry %s",
    (expiresAt) => {
      expect(
        SpaceAddonQuoteSchema.safeParse({ ...quote, expiresAt }).success
      ).toBe(false)
    }
  )
})
