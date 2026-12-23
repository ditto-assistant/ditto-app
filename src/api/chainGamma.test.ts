import { beforeEach, describe, expect, it, vi } from "vitest"
import { DittoHTTPError } from "@/types/errors"

const mocks = vi.hoisted(() => ({
  fetchDittoAPI: vi.fn(),
  fetchDittoAPIOrThrow: vi.fn(),
}))

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: mocks.fetchDittoAPI,
  fetchDittoAPIOrThrow: mocks.fetchDittoAPIOrThrow,
}))

const {
  ChainGammaStatusSchema,
  fetchChainGammaQuote,
  fetchChainGammaStakeQuote,
  fetchChainGammaStatus,
  isNetworkFailure,
  refreshChainGamma,
  unlinkChainGammaKey,
} = await import("./chainGamma")

const STATUS = {
  netuid: 118,
  genesisHash:
    "0x2f0555cc76fc2840a25a6ea3b9637146806f1f44b090c175ffde2a7e5ab36c03",
  rpcUrl: "wss://entrypoint-finney.opentensor.ai:443",
  serviceHotkey: "5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty",
  chainAvailable: true,
  servicePublished: true,
  gammaEnabled: true,
  tokensPerDollar: 1_000_000_000,
  creditedGamma: "12.5",
  creditedUnits: "12500000000",
  lastScanBlock: 123,
  keys: [
    {
      id: "4d1c3a3e-6f5c-4f7c-9a7f-2b0c2c9b1a10",
      address: "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY",
      cryptoType: "ed25519",
      createdAt: "2026-11-29T10:00:00Z",
      creditedGamma: "12.5",
      creditedUnits: "12500000000",
      uncreditedGamma: "0",
      uncreditedUnits: "0",
      deposit: {
        coldkey: "5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty",
        balanceGamma: "0.3",
        balanceUnits: "300000000",
        spendableGamma: "0.3",
        spendableUnits: "300000000",
      },
    },
  ],
}

describe("chain gamma API", () => {
  beforeEach(() => {
    mocks.fetchDittoAPI.mockReset()
    mocks.fetchDittoAPIOrThrow.mockReset()
  })

  it("parses the status contract", () => {
    expect(ChainGammaStatusSchema.parse(STATUS)).toEqual(STATUS)
    expect(
      ChainGammaStatusSchema.parse({
        ...STATUS,
        serviceHotkey: null,
        servicePublished: null,
        gammaEnabled: null,
        lastScanBlock: null,
        keys: [{ ...STATUS.keys[0], deposit: null }],
      }).keys[0]?.deposit
    ).toBeNull()
    // Chain down: uncredited amounts are unknown (null); credited ones still
    // come from the ledger and stay required.
    const chainDown = {
      ...STATUS,
      chainAvailable: false,
      keys: [
        { ...STATUS.keys[0], uncreditedGamma: null, uncreditedUnits: null },
      ],
    }
    expect(ChainGammaStatusSchema.parse(chainDown).keys[0]).toMatchObject({
      uncreditedUnits: null,
      creditedUnits: "12500000000",
    })
    expect(
      ChainGammaStatusSchema.safeParse({
        ...chainDown,
        keys: [{ ...chainDown.keys[0], creditedUnits: null }],
      }).success
    ).toBe(false)
    // A transaction amount must come as an integer string.
    expect(
      ChainGammaStatusSchema.safeParse({ ...STATUS, creditedUnits: "12.5" })
        .success
    ).toBe(false)
  })

  it("reads status with the account's token", async () => {
    mocks.fetchDittoAPI.mockResolvedValue({ ok: STATUS })
    await expect(fetchChainGammaStatus()).resolves.toEqual(STATUS)
    const [url, schema] = mocks.fetchDittoAPI.mock.calls[0]!
    // Function-form URL: refuses to send without a signed-in account.
    expect(typeof url).toBe("function")
    expect((url as (uid: string) => string)("u1")).toBe(
      "/api/v5/chain-gamma/status"
    )
    expect(schema).toBe(ChainGammaStatusSchema)
  })

  it("reads a 404 as the feature being off (hidden)", async () => {
    mocks.fetchDittoAPI.mockResolvedValue({
      err: new DittoHTTPError(404, "not found"),
    })
    await expect(fetchChainGammaStatus()).resolves.toBeNull()
    mocks.fetchDittoAPI.mockResolvedValue({
      err: new DittoHTTPError(404, "not found"),
    })
    await expect(refreshChainGamma()).resolves.toBeNull()
  })

  it("throws other failures so the card can say it couldn't load", async () => {
    const failure = new DittoHTTPError(500, "boom")
    mocks.fetchDittoAPI.mockResolvedValue({ err: failure })
    await expect(fetchChainGammaStatus()).rejects.toBe(failure)
    const limited = new DittoHTTPError(429, "slow down")
    mocks.fetchDittoAPI.mockResolvedValue({ err: limited })
    await expect(refreshChainGamma()).rejects.toBe(limited)
  })

  it("refreshes with an empty POST", async () => {
    mocks.fetchDittoAPI.mockResolvedValue({ ok: STATUS })
    await expect(refreshChainGamma()).resolves.toEqual(STATUS)
    const [url, , options] = mocks.fetchDittoAPI.mock.calls[0]!
    expect((url as (uid: string) => string)("u1")).toBe(
      "/api/v5/chain-gamma/refresh"
    )
    expect(options).toEqual({ method: "POST" })
  })

  it("reads the backend quote as exact units", async () => {
    mocks.fetchDittoAPIOrThrow.mockResolvedValue({
      amountRao: "1000000000",
      gammaUnits: "12500000000",
      gamma: "12.5",
      minGammaUnits: "11875000000",
      alphaBurned: "300000000000",
      taoValueRao: "1000000000",
      block: 7_000_000,
      toleranceBps: 500,
    })
    await expect(fetchChainGammaQuote(1_000_000_000n)).resolves.toEqual({
      gammaUnits: 12_500_000_000n,
      minGammaUnits: 11_875_000_000n,
    })
    const [url] = mocks.fetchDittoAPIOrThrow.mock.calls[0]!
    expect((url as (uid: string) => string)("u1")).toBe(
      "/api/v5/chain-gamma/quote?amountRao=1000000000"
    )
  })

  it("asks for a stake quote with amountAlpha and checks the echo", async () => {
    const stakeQuote = {
      amountAlpha: "10000000000",
      gammaUnits: "4000000000",
      gamma: "4",
      minGammaUnits: "3800000000",
      alphaBurned: "10000000000",
      taoValueRao: "4000000000",
      block: 7_000_001,
      toleranceBps: 500,
    }
    mocks.fetchDittoAPIOrThrow.mockResolvedValue(stakeQuote)
    await expect(fetchChainGammaStakeQuote(10_000_000_000n)).resolves.toEqual({
      gammaUnits: 4_000_000_000n,
      minGammaUnits: 3_800_000_000n,
    })
    const [url] = mocks.fetchDittoAPIOrThrow.mock.calls[0]!
    expect((url as (uid: string) => string)("u1")).toBe(
      "/api/v5/chain-gamma/quote?amountAlpha=10000000000"
    )
    // A TAO answer to a stake question is refused.
    mocks.fetchDittoAPIOrThrow.mockResolvedValue({
      ...stakeQuote,
      amountAlpha: undefined,
      amountRao: "10000000000",
    })
    await expect(
      fetchChainGammaStakeQuote(10_000_000_000n)
    ).rejects.toMatchObject({ code: "chain_gamma_quote_failed" })
  })

  it("refuses a quote for another amount", async () => {
    mocks.fetchDittoAPIOrThrow.mockResolvedValue({
      amountRao: "2",
      gammaUnits: "1",
      gamma: "0.000000001",
      minGammaUnits: "0",
      alphaBurned: "0",
      taoValueRao: "0",
      block: 1,
      toleranceBps: 500,
    })
    await expect(fetchChainGammaQuote(1n)).rejects.toMatchObject({
      code: "chain_gamma_quote_failed",
    })
  })

  it("passes a 409 refusal through", async () => {
    const refusal = new DittoHTTPError(409, "refused")
    mocks.fetchDittoAPIOrThrow.mockRejectedValue(refusal)
    await expect(fetchChainGammaQuote(1n)).rejects.toBe(refusal)
  })

  it("calls only an unreached request a network failure", () => {
    expect(isNetworkFailure(new TypeError("Failed to fetch"))).toBe(true)
    expect(isNetworkFailure(new DittoHTTPError(503, "down"))).toBe(false)
    expect(isNetworkFailure(new Error("boom"))).toBe(false)
  })

  it("unlinks a key by id", async () => {
    mocks.fetchDittoAPIOrThrow.mockResolvedValue(undefined)
    await unlinkChainGammaKey("a/b")
    const [url, , options] = mocks.fetchDittoAPIOrThrow.mock.calls[0]!
    expect((url as (uid: string) => string)("u1")).toBe(
      "/api/v5/chain-gamma/keys/a%2Fb"
    )
    expect(options).toEqual({ method: "DELETE" })
  })
})
