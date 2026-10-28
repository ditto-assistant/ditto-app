import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  approveWalletPayment,
  connectPaymentWallet,
  QUALIFIED_RUNTIME_CODE_HASH,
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
  exactFee: vi.fn(),
  walletSign: vi.fn(),
  code: vi.fn(),
  runtime: vi.fn(),
}))
vi.mock("@polkadot/extension-dapp", () => ({
  web3Enable: mocks.enable,
  web3Accounts: mocks.accounts,
  web3FromSource: mocks.from,
}))
vi.mock("@polkadot/api", () => ({
  WsProvider: class {
    disconnect = mocks.disconnect
    send = mocks.exactFee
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
    mocks.walletSign.mockResolvedValue({ id: 1, signature: "0xsignature" })
    mocks.from.mockResolvedValue({ signer: { signPayload: mocks.walletSign } })
    mocks.exactFee.mockResolvedValue({ partialFee: "100" })
    mocks.code.mockResolvedValue({ toJSON: () => QUALIFIED_RUNTIME_CODE_HASH })
    mocks.runtime.mockResolvedValue({
      specVersion: { toNumber: () => 486 },
      transactionVersion: { toNumber: () => 1 },
    })
    mocks.sign.mockImplementation(async (_address, options) => {
      await options.signer.signPayload({
        address: payer,
        genesisHash: genesis,
        specVersion: "0x01e6",
        transactionVersion: "0x01",
        method: "0x0b02",
        tip: "0x00",
        nonce: "0x01",
        era: "0x0500",
        blockHash: "0x" + "1".repeat(64),
        blockNumber: "0x01",
        version: 4,
        assetId: null,
        mode: 0,
        withSignedTransaction: false,
      })
    })
    mocks.send.mockResolvedValue("0xaccepted")
    mocks.fee.mockResolvedValue({ partialFee: { toString: () => "100" } })
    const tx = {
      paymentInfo: mocks.fee,
      signAsync: mocks.sign,
      send: mocks.send,
      method: { toHex: () => "0x0b02" },
      toHex: () => "0xsigned",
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
      rpc: {
        state: { getStorageHash: mocks.code, getRuntimeVersion: mocks.runtime },
        chain: {
          getBlockHash: async () => ({ toHex: () => "0xbest" }),
          getFinalizedHead: async () => ({ toHex: () => "0xfinal" }),
        },
        payment: { queryInfo: mocks.exactFee },
      },
      registry: {
        createType: (kind: string) =>
          kind === "ExtrinsicEra"
            ? {
                isMortalEra: true,
                asMortalEra: { period: { toNumber: () => 64 } },
              }
            : {
                isSigned: true,
                type: 4,
                signer: { toString: () => payer },
                method: { toHex: () => "0x0b02" },
                tip: { toString: () => "0" },
                nonce: { toString: () => "1" },
                era: { toHex: () => "0x0500" },
              },
      },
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
    const signing = mocks.sign.getMockImplementation()!
    mocks.sign.mockImplementation(async (...args) => {
      await signing(...args)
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
  it("queries fees for exact signed bytes before recording identity and broadcasting", async () => {
    await approveWalletPayment(
      paymentIntent(),
      paymentStatus(),
      { address: payer, name: "Test", source: "test" },
      () => true,
      async () => {
        expect(mocks.exactFee).toHaveBeenCalledWith("payment_queryInfo", [
          "0xsigned",
          "0xbest",
        ])
        expect(mocks.send).not.toHaveBeenCalled()
      }
    )
    expect(mocks.walletSign).toHaveBeenCalledOnce()
    expect(mocks.exactFee).toHaveBeenCalledTimes(2)
    expect(mocks.sign.mock.calls[0][1]).toMatchObject({
      tip: 0,
      withSignedTransaction: false,
    })
  })
  it("refuses a raised exact signed fee before recording or sending", async () => {
    mocks.exactFee.mockResolvedValue({ partialFee: "500001" })
    const hint = vi.fn()
    await expect(
      approveWalletPayment(
        paymentIntent(),
        paymentStatus(),
        { address: payer, name: "Test", source: "test" },
        () => true,
        hint
      )
    ).rejects.toMatchObject({ kind: "fee" })
    expect(mocks.walletSign).toHaveBeenCalledOnce()
    expect(hint).not.toHaveBeenCalled()
    expect(mocks.send).not.toHaveBeenCalled()
  })
  it("uses the quoted payer allowance independently of the worker reserve", async () => {
    const intent = paymentIntent()
    intent.prepared!.quote.payerFeeRao = "900000"
    intent.prepared!.quote.feeRao = "1"
    mocks.exactFee.mockResolvedValue({ partialFee: "800000" })
    await approveWalletPayment(
      intent,
      paymentStatus(),
      { address: payer, name: "Test", source: "test" },
      () => true,
      vi.fn()
    )
    expect(mocks.send).toHaveBeenCalledOnce()
  })
  it("refuses a missing payer fee policy before accessing the wallet", async () => {
    const intent = paymentIntent()
    delete intent.prepared!.quote.payerFeeRao
    await expect(
      approveWalletPayment(
        intent,
        paymentStatus(),
        { address: payer, name: "Test", source: "test" },
        () => true,
        vi.fn()
      )
    ).rejects.toMatchObject({ kind: "unsafe" })
    expect(mocks.create).not.toHaveBeenCalled()
  })
  it("refuses malformed exact-fee responses before recording a payment", async () => {
    mocks.exactFee.mockResolvedValue({ partialFee: 100 })
    const hint = vi.fn()
    await expect(
      approveWalletPayment(
        paymentIntent(),
        paymentStatus(),
        { address: payer, name: "Test", source: "test" },
        () => true,
        hint
      )
    ).rejects.toMatchObject({ kind: "unsafe" })
    expect(hint).not.toHaveBeenCalled()
    expect(mocks.send).not.toHaveBeenCalled()
  })
  it("refuses code substitution before requesting a signature", async () => {
    mocks.code.mockResolvedValue({ toJSON: () => "0xwrong" })
    await expect(
      approveWalletPayment(
        paymentIntent(),
        paymentStatus(),
        { address: payer, name: "Test", source: "test" },
        () => true,
        vi.fn()
      )
    ).rejects.toMatchObject({ kind: "unsafe" })
    expect(mocks.walletSign).not.toHaveBeenCalled()
    expect(mocks.send).not.toHaveBeenCalled()
  })
  it.each(["account", "expiry"])(
    "does not broadcast after %s changes during the last signed-fee RPC",
    async (kind) => {
      const intent = paymentIntent()
      let current = true,
        calls = 0
      mocks.exactFee.mockImplementation(async () => {
        if (++calls === 2) {
          if (kind === "account") current = false
          else intent.prepared!.quote.expiresAt = new Date(0).toISOString()
        }
        return { partialFee: "100" }
      })
      await expect(
        approveWalletPayment(
          intent,
          paymentStatus(),
          { address: payer, name: "Test", source: "test" },
          () => current,
          vi.fn()
        )
      ).rejects.toMatchObject({
        kind: kind === "account" ? "changed" : "expired",
      })
      expect(mocks.send).not.toHaveBeenCalled()
    }
  )
  it("refuses a wallet-replaced transaction", async () => {
    mocks.walletSign.mockResolvedValue({
      id: 1,
      signature: "0xsignature",
      signedTransaction: "0xreplacement",
    })
    await expect(
      approveWalletPayment(
        paymentIntent(),
        paymentStatus(),
        { address: payer, name: "Test", source: "test" },
        () => true,
        vi.fn()
      )
    ).rejects.toMatchObject({ kind: "unsafe" })
    expect(mocks.send).not.toHaveBeenCalled()
  })
  it.each([
    "tip",
    "genesisHash",
    "method",
    "specVersion",
    "transactionVersion",
    "era",
  ])(
    "refuses an altered signing payload %s before wallet approval",
    async (field) => {
      const signing = mocks.sign.getMockImplementation()!
      mocks.sign.mockImplementation(async (address, options) =>
        signing(address, {
          ...options,
          signer: {
            signPayload: (payload: Record<string, unknown>) =>
              options.signer.signPayload({
                ...payload,
                [field]: field === "tip" ? "0x01" : "0x00",
              }),
          },
        })
      )
      await expect(
        approveWalletPayment(
          paymentIntent(),
          paymentStatus(),
          { address: payer, name: "Test", source: "test" },
          () => true,
          vi.fn()
        )
      ).rejects.toMatchObject({ kind: "unsafe" })
      expect(mocks.walletSign).not.toHaveBeenCalled()
      expect(mocks.send).not.toHaveBeenCalled()
    }
  )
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
