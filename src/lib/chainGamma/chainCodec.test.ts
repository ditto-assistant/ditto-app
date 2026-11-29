import { describe, expect, it } from "vitest"
import {
  assertGenesis,
  depositFromJSON,
  encodeQuoteArgs,
  FINNEY_GENESIS,
  quoteGammaFromJSON,
  quoteGammaFromScale,
  toBigInt,
  trustedRpcUrl,
} from "./chainCodec"

describe("chain gamma codec", () => {
  it("accepts only wss:443 at public Opentensor hosts", () => {
    expect(trustedRpcUrl("wss://entrypoint-finney.opentensor.ai:443")).toBe(
      "wss://entrypoint-finney.opentensor.ai:443"
    )
    expect(trustedRpcUrl("wss://archive.chain.opentensor.ai")).toBe(
      "wss://archive.chain.opentensor.ai:443"
    )
    expect(trustedRpcUrl("wss://lite.chain.opentensor.ai:443")).toBe(
      "wss://lite.chain.opentensor.ai:443"
    )
    for (const url of [
      "ws://entrypoint-finney.opentensor.ai:443",
      "wss://entrypoint-finney.opentensor.ai:9944",
      "wss://evil.example:443",
      "wss://entrypoint-finney.opentensor.ai.evil.example:443",
      "wss://user:pw@entrypoint-finney.opentensor.ai:443",
      "https://entrypoint-finney.opentensor.ai",
      "not a url",
    ]) {
      expect(() => trustedRpcUrl(url), url).toThrowError(
        expect.objectContaining({ code: "chain_gamma_rpc_untrusted" })
      )
    }
  })

  it("refuses any chain but Finney", () => {
    expect(() => assertGenesis(FINNEY_GENESIS, FINNEY_GENESIS)).not.toThrow()
    expect(() =>
      assertGenesis(
        FINNEY_GENESIS.toUpperCase().replace("0X", "0x"),
        FINNEY_GENESIS
      )
    ).not.toThrow()
    expect(() =>
      assertGenesis(`0x${"00".repeat(32)}`, FINNEY_GENESIS)
    ).toThrow()
    // Even if the backend named another genesis, the app only takes Finney.
    const other = `0x${"11".repeat(32)}`
    expect(() => assertGenesis(other, other)).toThrow()
  })

  it("reads u64 codec values", () => {
    expect(toBigInt(5)).toBe(5n)
    expect(toBigInt("0x10")).toBe(16n)
    expect(toBigInt("18446744073709551615")).toBe(18_446_744_073_709_551_615n)
    expect(toBigInt(-1)).toBeNull()
    expect(toBigInt(1.5)).toBeNull()
    expect(toBigInt("x")).toBeNull()
  })

  it("takes the gamma out of a sim_mint_gamma quote", () => {
    expect(quoteGammaFromJSON({ ok: [100, "0x20", "12500000000"] })).toBe(
      12_500_000_000n
    )
    expect(() => quoteGammaFromJSON({ err: { module: {} } })).toThrowError(
      expect.objectContaining({ code: "chain_gamma_quote_failed" })
    )
    expect(() => quoteGammaFromJSON(null)).toThrow()
  })

  it("decodes the raw SCALE quote and encodes its arguments", () => {
    const bytes = new Uint8Array(25)
    bytes[0] = 0 // Ok
    // gamma = 0x0102 at offset 17, little-endian.
    bytes[17] = 0x02
    bytes[18] = 0x01
    expect(quoteGammaFromScale(bytes)).toBe(0x0102n)
    const err = new Uint8Array(25)
    err[0] = 1
    expect(() => quoteGammaFromScale(err)).toThrow()
    expect(Array.from(encodeQuoteArgs(118, 1_000_000_000n))).toEqual([
      118, 0, 0x00, 0xca, 0x9a, 0x3b, 0, 0, 0, 0,
    ])
  })

  it("reads a deposit and caps spendable at its balance", () => {
    expect(
      depositFromJSON({
        deposit: { coldkey: "5x", balance: 300_000_000 },
        spendable: "300000000",
      })
    ).toEqual({ balance: 300_000_000n, spendable: 300_000_000n })
    expect(depositFromJSON({ deposit: { balance: 1 }, spendable: 5 })).toEqual({
      balance: 1n,
      spendable: 1n,
    })
    expect(depositFromJSON(null)).toBeNull()
  })
})
