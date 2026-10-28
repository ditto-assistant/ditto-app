import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  approveWalletPayment,
  connectPaymentWallet,
  validatePaymentCall,
} from "./bittensorPaymentWallet"
import {
  genesis,
  payer,
  paymentIntent,
  paymentStatus,
} from "./bittensorPaymentWallet.testdata"
import type { WalletCall } from "@/api/liveCryptoPayments"
const mocks = vi.hoisted(() => ({
  accounts: vi.fn(),
  enable: vi.fn(),
  from: vi.fn(),
  create: vi.fn(),
  sign: vi.fn(),
  send: vi.fn(),
  disconnect: vi.fn(),
  fee: vi.fn(),
}))
vi.mock("@polkadot/extension-dapp", () => ({
  web3Enable: mocks.enable,
  web3Accounts: mocks.accounts,
  web3FromSource: mocks.from,
}))
vi.mock("@polkadot/api", () => ({
  WsProvider: class {
    disconnect = mocks.disconnect
  },
  ApiPromise: { create: mocks.create },
}))
describe("Bittensor payment wallet", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.enable.mockResolvedValue([{}])
    mocks.accounts.mockResolvedValue([
      {
        address: payer,
        type: "sr25519",
        meta: { name: "Test wallet", source: "test" },
      },
    ])
    mocks.from.mockResolvedValue({ signer: {} })
    mocks.sign.mockResolvedValue(undefined)
    mocks.send.mockResolvedValue("0xaccepted")
    mocks.fee.mockResolvedValue({ partialFee: { toString: () => "100" } })
    const tx = {
      paymentInfo: mocks.fee,
      signAsync: mocks.sign,
      send: mocks.send,
      hash: { toHex: () => "0x" + "a".repeat(64) },
    }
    const factory = (names: string[], implementation = vi.fn()) =>
      Object.assign(implementation, {
        meta: { args: names.map((name) => ({ name })) },
      })
    mocks.create.mockResolvedValue({
      genesisHash: { toHex: () => genesis },
      isReadyOrError: Promise.resolve(),
      disconnect: mocks.disconnect,
      tx: {
        balances: { transferKeepAlive: factory(["dest", "value"]) },
        subtensorModule: {
          transferStake: factory([
            "destination_coldkey",
            "hotkey",
            "origin_netuid",
            "destination_netuid",
            "alpha_amount",
          ]),
        },
        system: { remarkWithEvent: factory(["remark"]) },
        utility: {
          batchAll: factory(
            ["calls"],
            vi.fn(() => tx)
          ),
        },
      },
    })
  })
  it("only requests wallet access after explicit connection", async () => {
    expect(mocks.enable).not.toHaveBeenCalled()
    expect(await connectPaymentWallet()).toEqual([
      { address: payer, name: "Test wallet", source: "test" },
    ])
    expect(mocks.enable).toHaveBeenCalledWith("Ditto payments")
  })
  it("explains when a connected extension has no native Bittensor account", async () => {
    mocks.accounts.mockResolvedValue([
      {
        address: "0x123",
        type: "ethereum",
        meta: { name: "EVM", source: "test" },
      },
    ])
    await expect(connectPaymentWallet()).rejects.toMatchObject({
      kind: "unavailable",
    })
  })
  it("accepts only the exact payment and intent remark", () => {
    expect(validatePaymentCall(paymentIntent(), paymentStatus())).toHaveLength(
      2
    )
  })
  it.each([
    "destination",
    "amount",
    "call",
    "remark",
    "chain",
    "validator",
    "extra",
  ])("refuses a changed %s before loading a signer", async (mutation) => {
    const p = paymentIntent(),
      s = paymentStatus(),
      calls = p.prepared!.walletCall!.args.calls as WalletCall[]
    if (mutation === "destination") calls[0]!.args.dest = payer
    if (mutation === "amount") calls[0]!.args.value = "999999999"
    if (mutation === "call") calls[0]!.function = "transfer_all"
    if (mutation === "remark") calls[1]!.args.remark = "0x00"
    if (mutation === "chain") p.prepared!.chain.genesis = "0x" + "0".repeat(64)
    if (mutation === "validator") p.prepared!.validatorHotkey = payer
    if (mutation === "extra") calls.push(calls[0]!)
    await expect(
      approveWalletPayment(
        p,
        s,
        { address: payer, name: "Test", source: "test" },
        () => true,
        vi.fn()
      )
    ).rejects.toMatchObject({ kind: "unsafe" })
    expect(mocks.create).not.toHaveBeenCalled()
    expect(mocks.sign).not.toHaveBeenCalled()
  })
  it("refuses cross-subnet alpha transfers", () => {
    const p = paymentIntent()
    p.asset = "alpha"
    p.netuid = 1
    p.sourceHotkey = payer
    ;(p.prepared!.walletCall!.args.calls as WalletCall[])[0] = {
      module: "SubtensorModule",
      function: "transfer_stake",
      args: {
        destination_coldkey: p.prepared!.treasuryAddress,
        hotkey: payer,
        origin_netuid: 1,
        destination_netuid: 118,
        alpha_amount: "100000000",
      },
    }
    expect(() => validatePaymentCall(p, paymentStatus())).toThrow()
  })
  it("refuses an expired quote and an already recorded payment", () => {
    const p = paymentIntent()
    p.prepared!.quote.expiresAt = new Date(Date.now() - 1).toISOString()
    expect(() => validatePaymentCall(p, paymentStatus())).toThrow()
    const sent = paymentIntent()
    sent.transactionHash = "0xsent"
    expect(() => validatePaymentCall(sent, paymentStatus())).toThrow()
  })
  it("records signed identity before sending and never claims chain finality", async () => {
    const hint = vi.fn(async () => {
      expect(mocks.sign).toHaveBeenCalledOnce()
      expect(mocks.send).not.toHaveBeenCalled()
    })
    expect(
      await approveWalletPayment(
        paymentIntent(),
        paymentStatus(),
        { address: payer, name: "Test", source: "test" },
        () => true,
        hint
      )
    ).toMatch(/^0xa{64}$/)
    expect(hint).toHaveBeenCalledOnce()
    expect(mocks.send).toHaveBeenCalledOnce()
    expect(mocks.disconnect).toHaveBeenCalledOnce()
  })
  it("does not broadcast when recording the hint fails", async () => {
    await expect(
      approveWalletPayment(
        paymentIntent(),
        paymentStatus(),
        { address: payer, name: "Test", source: "test" },
        () => true,
        async () => {
          throw new Error("offline")
        }
      )
    ).rejects.toThrow("offline")
    expect(mocks.send).not.toHaveBeenCalled()
  })
  it("does not broadcast after account change during approval", async () => {
    let current = true
    mocks.sign.mockImplementation(async () => {
      current = false
    })
    await expect(
      approveWalletPayment(
        paymentIntent(),
        paymentStatus(),
        { address: payer, name: "Test", source: "test" },
        () => current,
        vi.fn()
      )
    ).rejects.toMatchObject({ kind: "changed" })
    expect(mocks.send).not.toHaveBeenCalled()
  })
  it("handles rejected approval without broadcast", async () => {
    mocks.sign.mockRejectedValue(new Error("wallet denied"))
    await expect(
      approveWalletPayment(
        paymentIntent(),
        paymentStatus(),
        { address: payer, name: "Test", source: "test" },
        () => true,
        vi.fn()
      )
    ).rejects.toMatchObject({ kind: "rejected" })
    expect(mocks.send).not.toHaveBeenCalled()
  })
  it("refuses mismatched runtime genesis and raised fees", async () => {
    const api = await mocks.create()
    api.genesisHash.toHex = () => "0xwrong"
    await expect(
      approveWalletPayment(
        paymentIntent(),
        paymentStatus(),
        { address: payer, name: "Test", source: "test" },
        () => true,
        vi.fn()
      )
    ).rejects.toMatchObject({ kind: "unsafe" })
    api.genesisHash.toHex = () => genesis
    mocks.fee.mockResolvedValue({ partialFee: { toString: () => "1000001" } })
    await expect(
      approveWalletPayment(
        paymentIntent(),
        paymentStatus(),
        { address: payer, name: "Test", source: "test" },
        () => true,
        vi.fn()
      )
    ).rejects.toMatchObject({ kind: "fee" })
    expect(mocks.sign).not.toHaveBeenCalled()
  })
  it("refuses an unexpected runtime argument layout", async () => {
    const api = await mocks.create()
    api.tx.balances.transferKeepAlive.meta.args.reverse()
    await expect(
      approveWalletPayment(
        paymentIntent(),
        paymentStatus(),
        { address: payer, name: "Test", source: "test" },
        () => true,
        vi.fn()
      )
    ).rejects.toMatchObject({ kind: "unsafe" })
    expect(mocks.sign).not.toHaveBeenCalled()
  })
  it("refuses an untrusted RPC and a zero minimum stake", () => {
    const foreign = paymentIntent()
    foreign.prepared!.chain.rpc = "wss://untrusted.invalid"
    expect(() => validatePaymentCall(foreign, paymentStatus())).toThrow()
    const zero = paymentIntent()
    zero.prepared!.quote.minDittoRao = "0"
    expect(() => validatePaymentCall(zero, paymentStatus())).toThrow()
  })
})
