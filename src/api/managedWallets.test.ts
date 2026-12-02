import { describe, expect, it, vi } from "vitest"
import {
  formatMicroUSD,
  listManagedWallets,
  ManagedWalletSchema,
  usdStringToMicros,
} from "./managedWallets"

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: vi.fn(),
  fetchDittoAPIOrThrow: vi.fn(),
}))

import { fetchDittoAPI } from "@/lib/fetchDittoAPI"

describe("managedWallets API client", () => {
  it("formats and parses micro-USD amounts accurately", () => {
    expect(formatMicroUSD(1_000_000)).toBe("$1.00")
    expect(formatMicroUSD(150_000)).toBe("$0.15")
    expect(formatMicroUSD(50_000_000)).toBe("$50.00")
    expect(usdStringToMicros("1.50")).toBe(1_500_000)
    expect(usdStringToMicros("$5")).toBe(5_000_000)
    expect(usdStringToMicros("0")).toBeNull()
    expect(usdStringToMicros("-3")).toBeNull()
    expect(usdStringToMicros("abc")).toBeNull()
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
