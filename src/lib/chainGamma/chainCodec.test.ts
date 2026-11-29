import { describe, expect, it } from "vitest"
import {
  assertGenesis,
  depositFromJSON,
  FINNEY_GENESIS,
  mintGammaArgs,
  mintGammaWithStakeArgs,
  quoteGammaFromJSON,
  stakePositionsFromJSON,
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

  // Public dev addresses: //Alice (payment key), //Dave and //Eve (validators).
  const PAYMENT_KEY = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY"
  const PAYMENT_KEY_POLKADOT =
    "15oF4uVJwmo4TdGW7VfQxNLavjCXviqxT9S1MgbjMNHr6Sp5"
  const DAVE = "5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYum3PTXFy"
  const EVE = "5HGjWAeFDfFCWPsjFQdVV2Msvz2XtMktvgocEZcCj68kUMaw"

  it("lists only SN118 positions with stake, never a payment key", () => {
    const json = [
      { hotkey: DAVE, coldkey: "5c", netuid: 118, stake: 2_000_000_000 },
      { hotkey: EVE, coldkey: "5c", netuid: 118, stake: "0x2540be400" },
      { hotkey: DAVE, coldkey: "5c", netuid: 1, stake: 9_000_000_000 },
      { hotkey: EVE, coldkey: "5c", netuid: 118, stake: 0 },
      // The payment key, under another SS58 prefix, is still excluded.
      { hotkey: PAYMENT_KEY_POLKADOT, coldkey: "5c", netuid: 118, stake: 5 },
      { coldkey: "5c", netuid: 118, stake: 7 },
    ]
    expect(stakePositionsFromJSON(json, 118, [PAYMENT_KEY])).toEqual([
      { hotkey: EVE, alphaUnits: 10_000_000_000n },
      { hotkey: DAVE, alphaUnits: 2_000_000_000n },
    ])
    expect(stakePositionsFromJSON(null, 118)).toEqual([])
  })

  it("builds mint_gamma (166) arguments in dispatch order", () => {
    expect(
      mintGammaArgs({
        hotkey: PAYMENT_KEY,
        netuid: 118,
        amountRao: 5n,
        minAmountOut: 4n,
      })
    ).toEqual([PAYMENT_KEY, 118, 5n, 4n, null])
  })

  it("builds mint_gamma_with_stake (167) arguments in v497 dispatch order", () => {
    // origin_hotkey, destination_hotkey, netuid, alpha_amount,
    // min_amount_out, daily_spend_cap (None).
    expect(
      mintGammaWithStakeArgs({
        originHotkey: DAVE,
        destinationHotkey: PAYMENT_KEY,
        netuid: 118,
        amountAlpha: 12_500_000_000n,
        minAmountOut: 11_000_000n,
      })
    ).toEqual([DAVE, PAYMENT_KEY, 118, 12_500_000_000n, 11_000_000n, null])
  })

  it("refuses the payment key as the stake origin", () => {
    expect(() =>
      mintGammaWithStakeArgs({
        originHotkey: PAYMENT_KEY_POLKADOT,
        destinationHotkey: PAYMENT_KEY,
        netuid: 118,
        amountAlpha: 1n,
        minAmountOut: 1n,
      })
    ).toThrowError(
      expect.objectContaining({ code: "chain_gamma_stake_origin_invalid" })
    )
  })
})
