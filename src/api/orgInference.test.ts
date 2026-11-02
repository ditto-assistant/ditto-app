import { describe, expect, it } from "vitest"
import { CompanyCreditsSchema } from "./orgInference"

describe("CompanyCreditsSchema", () => {
  it("accepts fractional millicents from the organization credits API", () => {
    const result = CompanyCreditsSchema.safeParse({
      balanceTokens: 1_234_567_890,
      balanceMillicents: 123_456.789,
      allowances: [],
      purchases: [],
      canManage: true,
    })

    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.balanceMillicents).toBe(123_456.789)
      expect(result.data.balanceTokens).toBe(1_234_567_890)
    }
  })

  it("still rejects a nonnumeric balance", () => {
    expect(
      CompanyCreditsSchema.safeParse({ balanceMillicents: "123.4" }).success
    ).toBe(false)
  })
})
