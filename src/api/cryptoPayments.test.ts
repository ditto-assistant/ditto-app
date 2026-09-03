import { describe, expect, it } from "vitest"
import {
  creditsPerUnit,
  CryptoDepositStatusSchema,
  formatCryptoAmount,
  formatUsdPrice,
  unitUsdFor,
} from "./cryptoPayments"

describe("cryptoPayments helpers", () => {
  it("converts a unit price into credits at 1B per dollar", () => {
    expect(creditsPerUnit(300, 1_000_000_000)).toBe(300_000_000_000)
    expect(creditsPerUnit(0.0312345, 1_000_000_000)).toBe(30_000_000)
    expect(creditsPerUnit(300, 1_000_000_000, 1000)).toBe(330_000_000_000)
    expect(creditsPerUnit(0, 1_000_000_000)).toBe(0)
    expect(creditsPerUnit(-1, 1_000_000_000)).toBe(0)
    // Cents floor parity with the backend's CentsForRao for one whole unit.
    expect(creditsPerUnit(1.15, 1_000_000_000)).toBe(114 * 10_000_000)
    expect(creditsPerUnit(0.29, 1_000_000_000)).toBe(28 * 10_000_000)
    // Bonus math stays exact for large bases.
    expect(creditsPerUnit(950, 1_000_000_000, 10_000)).toBe(1_900_000_000_000)
  })

  it("formats rao amounts and USD prices", () => {
    expect(formatCryptoAmount(1_250_000_000)).toBe("1.25")
    expect(formatCryptoAmount(0)).toBe("0")
    // Truncated, never rounded up past what was received.
    expect(formatCryptoAmount(3_880_401_618_502)).toBe("3880.401618")
    expect(formatCryptoAmount(1)).toBe("1.00e-9")
    expect(formatUsdPrice(312.5)).toBe("$312.50")
    expect(formatUsdPrice(0.0312)).toBe("$0.0312")
    expect(formatUsdPrice(0.000123)).toBe("$0.000123")
    expect(formatUsdPrice(0)).toBe("$0.00")
  })

  it("picks the unit price per asset", () => {
    const quote = {
      taoUsd: 300,
      dittoTao: 0.01,
      dittoUsd: 3,
      blockNumber: 1,
      blockHash: "0x",
      asOf: "2026-09-02T00:00:00Z",
    }
    expect(unitUsdFor(quote, "tao")).toBe(300)
    expect(unitUsdFor(quote, "ditto")).toBe(3)
  })

  it("parses the backend status shape, including the disabled form", () => {
    expect(
      CryptoDepositStatusSchema.parse({
        enabled: false,
        netuid: 0,
        address: "",
        creditsPerUsd: 1_000_000_000,
        bonusBps: 0,
        deposits: [],
      }).enabled
    ).toBe(false)
    const parsed = CryptoDepositStatusSchema.parse({
      enabled: true,
      netuid: 118,
      address: "5DCmV9qjs9YCxYATQC889sNRVouyPWHWTethqpcdEemxykDk",
      derivationPath: "/ditto/7",
      stakeHotkey: "5HEouuDaDASnWdqDwYtwQATS5z916W9DyDAtK6WyB2jPRReb",
      creditsPerUsd: 1_000_000_000,
      bonusBps: 0,
      quote: {
        taoUsd: 300,
        dittoTao: 0.0094,
        dittoUsd: 2.82,
        blockNumber: 7_000_000,
        blockHash: "0xabc",
        asOf: "2026-09-02T00:00:00Z",
      },
      lastSyncedBlock: 7_000_000,
      deposits: [
        {
          id: 1,
          asset: "tao",
          amountRao: 1_000_000_000,
          amount: "1",
          unitUsd: 300,
          usdCents: 30_000,
          credits: 300_000_000_000,
          blockNumber: 6_999_990,
          status: "credited",
          createdAt: "2026-09-02T00:00:00Z",
        },
      ],
    })
    expect(parsed.deposits[0]?.asset).toBe("tao")
    expect(parsed.quote?.dittoUsd).toBe(2.82)
  })
})
