import { describe, expect, it } from "vitest"
import { HttpsUrlSchema } from "@/api/httpsUrl"

describe("HttpsUrlSchema", () => {
  it("accepts https URLs", () => {
    expect(
      HttpsUrlSchema.safeParse("https://checkout.stripe.com/c/pay/cs_1").success
    ).toBe(true)
  })
  it.each(["javascript:alert(1)", "http://checkout.stripe.com/", "not a url"])(
    "rejects %s",
    (value) => {
      expect(HttpsUrlSchema.safeParse(value).success).toBe(false)
    }
  )
})
