import { beforeEach, describe, expect, it, vi } from "vitest"
import { FINNEY_GENESIS } from "./chainCodec"

// A fake @polkadot/api: no socket is opened and nothing is signed.
const fake = vi.hoisted(() => ({
  connect: vi.fn(),
  providerDisconnect: vi.fn(),
  create: vi.fn(),
  apiDisconnect: vi.fn(),
}))
vi.mock("@polkadot/api", () => ({
  WsProvider: class {
    connect = fake.connect
    disconnect = fake.providerDisconnect
  },
  ApiPromise: { create: fake.create },
}))
vi.mock("@polkadot/keyring", () => ({ Keyring: class {} }))

const { connectChainGamma } = await import("./polkadotChain")

const endpoint = {
  rpcUrl: "wss://entrypoint-finney.opentensor.ai:443",
  genesisHash: FINNEY_GENESIS,
  netuid: 118,
}

beforeEach(() => {
  fake.connect.mockReset().mockResolvedValue(undefined)
  fake.providerDisconnect.mockReset().mockResolvedValue(undefined)
  fake.apiDisconnect.mockReset().mockResolvedValue(undefined)
  fake.create.mockReset().mockResolvedValue({
    genesisHash: { toHex: () => FINNEY_GENESIS },
    disconnect: fake.apiDisconnect,
  })
})

describe("connectChainGamma", () => {
  it("reads a refused socket as unavailable and closes the provider", async () => {
    fake.connect.mockRejectedValue(new Error("ECONNREFUSED"))
    await expect(connectChainGamma(endpoint)).rejects.toMatchObject({
      code: "chain_gamma_unavailable",
    })
    expect(fake.providerDisconnect).toHaveBeenCalled()
    expect(fake.create).not.toHaveBeenCalled()
  })

  it("reads a failed API handshake as unavailable and closes the provider", async () => {
    fake.create.mockRejectedValue(new Error("handshake"))
    await expect(connectChainGamma(endpoint)).rejects.toMatchObject({
      code: "chain_gamma_unavailable",
    })
    expect(fake.providerDisconnect).toHaveBeenCalled()
  })

  it("disconnects from a node on another chain", async () => {
    fake.create.mockResolvedValue({
      genesisHash: { toHex: () => `0x${"11".repeat(32)}` },
      disconnect: fake.apiDisconnect,
    })
    await expect(connectChainGamma(endpoint)).rejects.toMatchObject({
      code: "chain_gamma_wrong_chain",
    })
    expect(fake.apiDisconnect).toHaveBeenCalled()
  })

  it("never dials an untrusted host", async () => {
    await expect(
      connectChainGamma({ ...endpoint, rpcUrl: "wss://evil.example:443" })
    ).rejects.toMatchObject({ code: "chain_gamma_rpc_untrusted" })
    expect(fake.connect).not.toHaveBeenCalled()
  })
})
