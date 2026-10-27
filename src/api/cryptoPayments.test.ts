import type { User } from "firebase/auth"
import { describe, expect, it, vi } from "vitest"
import {
  CryptoDepositStatusSchema,
  cryptoNetuid,
  formatCryptoQuote,
  getCryptoDeposit,
  simulateCryptoDeposit,
  validCryptoAmount,
} from "./cryptoPayments"

const fetchAPI = vi.hoisted(() => vi.fn())
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPIOrThrow: fetchAPI }))

describe("crypto payment account boundary", () => {
  it("pins reads and writes to the initiating Firebase account", async () => {
    const account = { uid: "account-a" } as User
    await getCryptoDeposit(account, 22)
    expect(fetchAPI).toHaveBeenLastCalledWith(
      "/api/v5/crypto/deposit?netuid=22",
      expect.anything(),
      { user: account, signal: undefined }
    )
    const request = {
      asset: "alpha" as const,
      netuid: 22,
      amount: "1.000000001",
      idempotencyKey: "reused-key",
    }
    await simulateCryptoDeposit(account, request)
    expect(fetchAPI).toHaveBeenLastCalledWith(
      "/api/v5/crypto/preview-deposits",
      expect.anything(),
      { method: "POST", body: request, user: account }
    )
    expect(request).not.toHaveProperty("uid")
  })
})

describe("crypto payment inputs", () => {
  it("does not round a positive sub-cent quote to zero", () => {
    expect(formatCryptoQuote(0.001)).toBe("$0.001")
    expect(formatCryptoQuote(0.000000001)).toBe("$0.000000001")
    expect(formatCryptoQuote(0.0000000001)).toBe("<$0.000000001")
  })
  it("accepts any bounded subnet number rather than a hardcoded list", () => {
    expect(cryptoNetuid("1")).toBe(1)
    expect(cryptoNetuid("22")).toBe(22)
    expect(cryptoNetuid("65535")).toBe(65535)
    for (const value of ["", "0", "65536", "1e2", "1.0", "-1", "1x"])
      expect(cryptoNetuid(value)).toBeNull()
  })
  it("rejects ambiguous and overprecision token amounts", () => {
    expect(validCryptoAmount("0.000000001")).toBe(true)
    expect(validCryptoAmount("10.123456789")).toBe(true)
    for (const value of [
      "",
      "0",
      "-1",
      "1e2",
      "1.1234567890",
      "Infinity",
      "1x",
    ])
      expect(validCryptoAmount(value)).toBe(false)
  })
  it("fails closed on an unknown operating mode", () => {
    expect(
      CryptoDepositStatusSchema.safeParse({
        enabled: true,
        mode: "something-new",
        address: null,
        quote: null,
        deposits: [],
      }).success
    ).toBe(false)
  })
})
