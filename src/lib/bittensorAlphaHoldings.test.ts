import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  discoverAlphaHoldings,
  HOLDINGS_RPC,
  parseAlphaHoldings,
} from "./bittensorAlphaHoldings"
import { FINNEY_GENESIS } from "./bittensorPaymentWallet"
import { payer } from "./bittensorPaymentWallet.testdata"
const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  query: vi.fn(),
  disconnect: vi.fn(),
  provider: vi.fn(),
  at: vi.fn(),
}))
vi.mock("@polkadot/api", () => ({
  ApiPromise: { create: mocks.create },
  WsProvider: class {
    constructor(...args: unknown[]) {
      mocks.provider(...args)
    }
    connect = vi.fn()
    disconnect = mocks.disconnect
  },
}))
const row = (overrides: Record<string, string> = {}) =>
  new Map(
    Object.entries({
      coldkey: payer,
      hotkey: payer,
      netuid: "118",
      stake: "90071992547409930",
      locked: "1",
      ...overrides,
    })
  )
describe("finalized alpha discovery", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.query.mockResolvedValue([row()])
    mocks.at.mockResolvedValue({
      call: { stakeInfoRuntimeApi: { getStakeInfoForColdkey: mocks.query } },
      query: {
        subtensorModule: {
          subnetIdentitiesV3: async () => ({
            unwrapOr: () =>
              new Map([["subnetName", { toUtf8: () => "Ditto" }]]),
          }),
        },
      },
    })
    mocks.create.mockResolvedValue({
      genesisHash: { toHex: () => FINNEY_GENESIS },
      rpc: { chain: { getFinalizedHead: async () => "finalized" } },
      at: mocks.at,
      disconnect: mocks.disconnect,
    })
  })
  it("preserves large balances and filters root and fully locked holdings without subnet allowlists", () => {
    expect(
      parseAlphaHoldings(
        [
          row(),
          row({ netuid: "28", stake: "5", locked: "5" }),
          row({ netuid: "0" }),
          row({ netuid: "279", stake: "10", locked: "2" }),
        ],
        payer
      ).map((h) => [h.netuid, h.availableRao])
    ).toEqual([
      [118, "90071992547409929"],
      [279, "8"],
    ])
  })
  it.each<Record<string, string>>([
    { coldkey: "different" },
    { netuid: "NaN" },
    { netuid: "" },
    { stake: "1.5" },
  ])("refuses malformed or other-account data", (mutation) => {
    expect(() => parseAlphaHoldings([row(mutation)], payer)).toThrow()
  })
  it("queries only the selected account at finality on pinned verified Finney", async () => {
    const holdings = await discoverAlphaHoldings(payer)
    expect(holdings[0]?.subnetName).toBe("Ditto")
    expect(mocks.provider).toHaveBeenCalledWith(HOLDINGS_RPC, false)
    expect(mocks.at).toHaveBeenCalledWith("finalized")
    expect(mocks.query).toHaveBeenCalledWith(payer)
    expect(mocks.disconnect).toHaveBeenCalledOnce()
  })
  it("refuses the wrong chain before querying public balances", async () => {
    const api = await mocks.create()
    api.genesisHash.toHex = () => "0xwrong"
    await expect(discoverAlphaHoldings(payer)).rejects.toMatchObject({
      kind: "unsafe",
    })
    expect(mocks.query).not.toHaveBeenCalled()
    expect(mocks.disconnect).toHaveBeenCalledOnce()
  })
})
