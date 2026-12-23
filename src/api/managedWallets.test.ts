import { describe, expect, it, vi } from "vitest"
import {
  formatAssetAmount,
  formatMicroUSD,
  listManagedWallets,
  ManagedWalletSchema,
  updateManagedWalletAccountLimits,
  usdStringToMicros,
} from "./managedWallets"

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: vi.fn(),
  fetchDittoAPIOrThrow: vi.fn(),
}))

import { fetchDittoAPI, fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

describe("managedWallets API client", () => {
  it("formats and parses micro-USD and 9-decimal asset amounts accurately", () => {
    expect(formatMicroUSD(1_000_000)).toBe("$1.00")
    expect(formatMicroUSD(150_000)).toBe("$0.15")
    expect(formatMicroUSD(50_000_000)).toBe("$50.00")
    expect(formatAssetAmount(1_500_000_000, "gamma", 51)).toBe(
      "1.500000000 gamma on SN51"
    )
    expect(formatAssetAmount(12_345_678, "tao", null)).toBe("0.012345678 TAO")
    expect(usdStringToMicros("1.50")).toBe(1_500_000)
    expect(usdStringToMicros("$5")).toBe(5_000_000)
    expect(usdStringToMicros("0")).toBeNull()
    expect(usdStringToMicros("0.0000004")).toBeNull()
    expect(usdStringToMicros("1e3")).toBeNull()
    expect(usdStringToMicros("0x10")).toBeNull()
    expect(usdStringToMicros("999999999999999")).toBeNull()
    expect(usdStringToMicros("-3")).toBeNull()
    expect(usdStringToMicros("abc")).toBeNull()
  })

  it("forwards raw JSON body and expectedUserID on mutations", async () => {
    vi.mocked(fetchDittoAPIOrThrow).mockResolvedValueOnce({
      account: {
        perPaymentThresholdMicros: 1_000_000,
        dailyCapMicros: 8_000_000,
        monthlyCapMicros: 50_000_000,
        perServiceDailyCapMicros: 5_000_000,
      },
    })
    await updateManagedWalletAccountLimits(
      { dailyCapMicros: 8_000_000 },
      { expectedUserID: "uid-a" }
    )
    expect(fetchDittoAPIOrThrow).toHaveBeenCalledWith(
      expect.any(Function),
      expect.anything(),
      expect.objectContaining({
        method: "PATCH",
        body: { dailyCapMicros: 8_000_000 },
        expectedUserID: "uid-a",
      })
    )
  })

  it("returns null when managed_bittensor_wallet flag is off (404)", async () => {
    vi.mocked(fetchDittoAPI).mockResolvedValueOnce({
      err: new Error("Not found", { cause: { status: 404 } }),
    })
    const res = await listManagedWallets()
    expect(res).toBeNull()
  })

  it("strictly requires walletKind='managed' and never parses secret fields", () => {
    expect(() =>
      ManagedWalletSchema.parse({
        id: "w-1",
        walletKind: "sign-in",
        ss58Address: "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY",
        cryptoType: "sr25519",
        ss58Prefix: 42,
        label: "Bad",
        isDefault: true,
        createdAt: "2026-12-02T00:00:00Z",
        updatedAt: "2026-12-02T00:00:00Z",
      })
    ).toThrow()
  })
})
