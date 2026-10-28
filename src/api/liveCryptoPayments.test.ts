import { describe, expect, it } from "vitest"
import {
  formatRao,
  LiveCryptoIntentSchema,
  LiveCryptoStatusSchema,
  parseCreditUsdCents,
} from "./liveCryptoPayments"
import {
  paymentIntent,
  paymentStatus,
} from "@/lib/bittensorPaymentWallet.testdata"
describe("live payment contract", () => {
  it("keeps unsupported methods visible as unavailable without addresses", () => {
    expect(
      LiveCryptoStatusSchema.parse({ mode: "unavailable", enabled: false })
        .intents
    ).toEqual([])
  })
  it("validates the prepared immutable intent", () => {
    expect(
      LiveCryptoIntentSchema.parse(paymentIntent()).prepared?.targetNetuid
    ).toBe(118)
    expect(LiveCryptoStatusSchema.parse(paymentStatus()).enabled).toBe(true)
  })
  it.each([
    ["25", 2500],
    ["1000", 100000],
    ["2500", 250000],
    ["2500.25", 250025],
    ["0.01", 1],
    ["1.005", null],
    ["1e3", null],
    ["-25", null],
    ["0", null],
    ["garbage", null],
  ])("parses exact USD input %s", (input, expected) => {
    expect(parseCreditUsdCents(String(input))).toBe(expected)
  })
  it("formats integer amounts without float loss", () => {
    expect(formatRao("1000000001")).toBe("1.000000001")
    expect(formatRao("9007199254740993")).toBe("9007199.254740993")
  })
})
