import type {
  LiveCryptoIntent,
  LiveCryptoStatus,
  WalletCall,
} from "@/api/liveCryptoPayments"

export const FINNEY_GENESIS =
  "0x2f0555cc76fc2840a25a6ea3b9637146806f1f44b090c175ffde2a7e5ab36c03"
export const QUALIFIED_RUNTIME_CODE_HASH =
  "0x49781ac4cfda0ac6cf6e53cfceea7c728394d9c28da7881f47e3fbfbc239800f"
export type PaymentWalletAccount = {
  address: string
  name: string
  source: string
}
export class PaymentWalletError extends Error {
  constructor(
    readonly kind:
      | "unavailable"
      | "changed"
      | "expired"
      | "unsafe"
      | "fee"
      | "rejected"
  ) {
    super(kind)
  }
}
const exactKeys = (object: Record<string, unknown>, keys: string[]) =>
  Object.keys(object).length === keys.length &&
  keys.every((key) => Object.hasOwn(object, key))
const expectedRemark = (id: string) =>
  `0x${Array.from(new TextEncoder().encode(`ditto-pay:v1:${id}`), (b) => b.toString(16).padStart(2, "0")).join("")}`

/** Never pass a generic server-provided call tree to a wallet. */
export function validatePaymentCall(
  intent: LiveCryptoIntent,
  status: LiveCryptoStatus,
  now = Date.now()
): WalletCall[] {
  const p = intent.prepared
  if (
    !p ||
    !status.enabled ||
    status.mode !== "live" ||
    !status.methods.includes("wallet") ||
    intent.transactionHash ||
    intent.status !== "ready" ||
    intent.method !== "wallet" ||
    !intent.senderAddress ||
    p.targetNetuid !== 118 ||
    p.chain.genesis.toLowerCase() !== FINNEY_GENESIS ||
    p.chain.runtimeSpec !== 486 ||
    p.chain.transactionVersion !== 1 ||
    p.chain.runtimeCodeHash !== QUALIFIED_RUNTIME_CODE_HASH ||
    !p.quote.payerFeeRao ||
    !/^\d+$/.test(p.quote.payerFeeRao) ||
    BigInt(p.quote.payerFeeRao) <= 0n ||
    p.treasuryAddress !== status.treasuryAddress ||
    p.validatorHotkey !== status.validatorHotkey
  )
    throw new PaymentWalletError("unsafe")
  if (
    !Number.isFinite(Date.parse(p.quote.expiresAt)) ||
    Date.parse(p.quote.expiresAt) <= now
  )
    throw new PaymentWalletError("expired")
  const url = new URL(p.chain.rpc)
  if (
    url.protocol !== "wss:" ||
    ![
      "entrypoint-finney.opentensor.ai",
      "archive.chain.opentensor.ai",
      "lite.chain.opentensor.ai",
    ].includes(url.hostname) ||
    (url.port !== "" && url.port !== "443") ||
    url.pathname !== "/" ||
    url.search ||
    url.username ||
    url.password ||
    url.hash
  )
    throw new PaymentWalletError("unsafe")
  if (p.quote.usdCents <= 0 || BigInt(p.quote.minDittoRao) <= 0n)
    throw new PaymentWalletError("unsafe")
  if (!/^\d+(?:\.\d{1,9})?$/.test(intent.amount))
    throw new PaymentWalletError("unsafe")
  const [whole, fraction = ""] = intent.amount.split(".")
  const rao = (
    BigInt(whole!) * 1_000_000_000n +
    BigInt(fraction.padEnd(9, "0"))
  ).toString()
  if (rao === "0") throw new PaymentWalletError("unsafe")
  const call = p.walletCall
  if (
    !call ||
    call.module !== "Utility" ||
    call.function !== "batch_all" ||
    !exactKeys(call.args, ["calls"]) ||
    !Array.isArray(call.args.calls) ||
    call.args.calls.length !== 2
  )
    throw new PaymentWalletError("unsafe")
  const [payment, remark] = call.args.calls as WalletCall[]
  if (
    !payment?.args ||
    !remark?.args ||
    remark.module !== "System" ||
    remark.function !== "remark_with_event" ||
    !exactKeys(remark.args, ["remark"]) ||
    remark.args.remark !== expectedRemark(intent.id)
  )
    throw new PaymentWalletError("unsafe")
  if (intent.asset === "tao") {
    if (
      payment.module !== "Balances" ||
      payment.function !== "transfer_keep_alive" ||
      !exactKeys(payment.args, ["dest", "value"]) ||
      payment.args.dest !== p.treasuryAddress ||
      payment.args.value !== rao
    )
      throw new PaymentWalletError("unsafe")
  } else if (
    payment.module !== "SubtensorModule" ||
    payment.function !== "transfer_stake" ||
    !exactKeys(payment.args, [
      "destination_coldkey",
      "hotkey",
      "origin_netuid",
      "destination_netuid",
      "alpha_amount",
    ]) ||
    payment.args.destination_coldkey !== p.treasuryAddress ||
    payment.args.hotkey !== intent.sourceHotkey ||
    payment.args.origin_netuid !== intent.netuid ||
    payment.args.destination_netuid !== intent.netuid ||
    payment.args.alpha_amount !== rao ||
    !intent.sourceHotkey ||
    !intent.netuid ||
    intent.netuid > 65535
  )
    throw new PaymentWalletError("unsafe")
  return [payment, remark]
}

export async function connectPaymentWallet(): Promise<PaymentWalletAccount[]> {
  const { web3Enable, web3Accounts } = await import("@polkadot/extension-dapp")
  if (!(await web3Enable("Ditto payments")).length)
    throw new PaymentWalletError("unavailable")
  const accounts = await web3Accounts({ ss58Format: 42 })
  const supported = accounts.filter(
    (a) => !a.type || a.type === "sr25519" || a.type === "ed25519"
  )
  if (!supported.length) throw new PaymentWalletError("unavailable")
  return supported.map((a) => ({
    address: a.address,
    name: a.meta.name ?? "Bittensor account",
    source: a.meta.source,
  }))
}

type WalletPayload = {
  address: string
  genesisHash: string
  specVersion: string
  transactionVersion: string
  method: string
  tip: string
  nonce: string
  era: string
  blockHash: string
  blockNumber: string
  version: number
  assetId?: string | null
  mode?: number
  withSignedTransaction?: boolean
}
export function validateWalletPayload(
  payload: WalletPayload,
  address: string,
  method: string
) {
  try {
    if (
      payload.address !== address ||
      payload.genesisHash !== FINNEY_GENESIS ||
      BigInt(payload.specVersion) !== 486n ||
      BigInt(payload.transactionVersion) !== 1n ||
      payload.method !== method ||
      BigInt(payload.tip) !== 0n ||
      BigInt(payload.nonce) < 0n ||
      payload.version !== 4 ||
      payload.assetId != null ||
      (payload.mode ?? 0) !== 0 ||
      payload.withSignedTransaction ||
      !/^0x[0-9a-f]{64}$/i.test(payload.blockHash) ||
      !/^0x[0-9a-f]{4}$/i.test(payload.era) ||
      BigInt(payload.blockNumber) <= 0n
    )
      throw new Error("unqualified payload")
  } catch {
    throw new PaymentWalletError("unsafe")
  }
}

export async function approveWalletPayment(
  intent: LiveCryptoIntent,
  status: LiveCryptoStatus,
  account: PaymentWalletAccount,
  isCurrent: () => boolean,
  beforeBroadcast: (txHash: string) => Promise<unknown>
): Promise<string> {
  const calls = validatePaymentCall(intent, status)
  if (!isCurrent() || account.address !== intent.senderAddress)
    throw new PaymentWalletError("changed")
  const [{ ApiPromise, WsProvider }, { web3Accounts, web3FromSource }] =
    await Promise.all([
      import("@polkadot/api"),
      import("@polkadot/extension-dapp"),
    ])
  const provider = new WsProvider(intent.prepared!.chain.rpc)
  let api: Awaited<ReturnType<typeof ApiPromise.create>> | undefined
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    api = await Promise.race([
      ApiPromise.create({ provider, noInitWarn: true }),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(
          () => reject(new PaymentWalletError("unavailable")),
          15000
        )
      }),
    ])
    await api.isReadyOrError
    if (api.genesisHash.toHex().toLowerCase() !== FINNEY_GENESIS)
      throw new PaymentWalletError("unsafe")
    const qualifiedAt = async (hash: string | { toHex(): string }) => {
      const [code, runtime] = await Promise.all([
        api!.rpc.state.getStorageHash(
          "0x3a636f6465",
          typeof hash === "string" ? hash : hash.toHex()
        ),
        api!.rpc.state.getRuntimeVersion(
          typeof hash === "string" ? hash : hash.toHex()
        ),
      ])
      if (
        code.toJSON() !== QUALIFIED_RUNTIME_CODE_HASH ||
        runtime.specVersion.toNumber() !== 486 ||
        runtime.transactionVersion.toNumber() !== 1
      )
        throw new PaymentWalletError("unsafe")
    }
    const qualifyHeads = async () => {
      const [best, finalized] = await Promise.all([
        api!.rpc.chain.getBlockHash(),
        api!.rpc.chain.getFinalizedHead(),
      ])
      await Promise.all([qualifiedAt(best), qualifiedAt(finalized)])
      return best
    }
    await qualifyHeads()
    const currentAccounts = await web3Accounts({ ss58Format: 42 })
    if (
      !isCurrent() ||
      !currentAccounts.some(
        (a) => a.address === account.address && a.meta.source === account.source
      )
    )
      throw new PaymentWalletError("changed")
    const injector = await web3FromSource(account.source)
    const payment = calls[0]!,
      remark = calls[1]!
    const checkArgs = (
      factory:
        | { meta: { args: { name: { toString(): string } }[] } }
        | undefined,
      expected: string[]
    ) => {
      const names = factory?.meta.args.map((arg) =>
        arg.name.toString().replaceAll("_", "").toLowerCase()
      )
      if (
        !names ||
        names.length !== expected.length ||
        names.some((name, index) => name !== expected[index])
      )
        throw new PaymentWalletError("unsafe")
    }
    checkArgs(api.tx.utility?.batchAll, ["calls"])
    checkArgs(api.tx.system?.remarkWithEvent, ["remark"])
    if (intent.asset === "tao")
      checkArgs(api.tx.balances?.transferKeepAlive, ["dest", "value"])
    else
      checkArgs(api.tx.subtensorModule?.transferStake, [
        "destinationcoldkey",
        "hotkey",
        "originnetuid",
        "destinationnetuid",
        "alphaamount",
      ])
    const paymentTx =
      intent.asset === "tao"
        ? api.tx.balances!.transferKeepAlive!(
            payment.args.dest,
            payment.args.value
          )
        : api.tx.subtensorModule!.transferStake!(
            payment.args.destination_coldkey,
            payment.args.hotkey,
            payment.args.origin_netuid,
            payment.args.destination_netuid,
            payment.args.alpha_amount
          )
    const tx = api.tx.utility!.batchAll!([
      paymentTx,
      api.tx.system!.remarkWithEvent!(remark.args.remark),
    ])
    const feeLimit = BigInt(intent.prepared!.quote.payerFeeRao!)
    if (feeLimit <= 0n) throw new PaymentWalletError("unsafe")
    const fee = await tx.paymentInfo(account.address, { nonce: -1, tip: 0 })
    if (BigInt(fee.partialFee.toString()) > feeLimit)
      throw new PaymentWalletError("fee")
    validatePaymentCall(intent, status)
    if (!isCurrent()) throw new PaymentWalletError("changed")
    let captured: WalletPayload | undefined
    const methodHex = tx.method.toHex()
    const signing = injector.signer.signPayload
    if (!signing) throw new PaymentWalletError("unavailable")
    try {
      await tx.signAsync(account.address, {
        signer: {
          signPayload: async (payload) => {
            if (captured || !isCurrent())
              throw new PaymentWalletError("changed")
            validateWalletPayload(payload, account.address, methodHex)
            const era = api!.registry.createType("ExtrinsicEra", payload.era)
            if (!era.isMortalEra || era.asMortalEra.period.toNumber() !== 64)
              throw new PaymentWalletError("unsafe")
            await qualifiedAt(payload.blockHash)
            validatePaymentCall(intent, status)
            if (!isCurrent()) throw new PaymentWalletError("changed")
            captured = structuredClone(payload)
            const result = await signing.call(
              injector.signer,
              structuredClone(payload)
            )
            // Never accept a wallet-replaced transaction. The SDK attaches only its signature to our original payload.
            if (result.signedTransaction) throw new PaymentWalletError("unsafe")
            return result
          },
        },
        nonce: -1,
        era: 64,
        tip: 0,
        withSignedTransaction: false,
      })
    } catch (error) {
      if (error instanceof PaymentWalletError) throw error
      throw new PaymentWalletError("rejected")
    }
    if (!captured) throw new PaymentWalletError("unsafe")
    const signedHex = tx.toHex()
    const decoded = api.registry.createType("Extrinsic", signedHex)
    if (
      !decoded.isSigned ||
      decoded.type !== 4 ||
      decoded.signer.toString() !== account.address ||
      decoded.method.toHex() !== methodHex ||
      decoded.tip.toString() !== "0" ||
      BigInt(decoded.nonce.toString()) !== BigInt(captured.nonce) ||
      decoded.era.toHex() !== captured.era
    )
      throw new PaymentWalletError("unsafe")
    const verifySignedFee = async () => {
      const hash = await qualifyHeads()
      // The node returns WeightV2; API17's legacy RPC decoder assumes WeightV1.
      // Read the same named RPC raw and validate its fee integer instead of guessing a type.
      const exact: unknown = await provider.send("payment_queryInfo", [
        signedHex,
        hash.toHex(),
      ])
      if (
        !exact ||
        typeof exact !== "object" ||
        !("partialFee" in exact) ||
        typeof exact.partialFee !== "string" ||
        !/^(?:[0-9]+|0x[0-9a-f]+)$/i.test(exact.partialFee)
      )
        throw new PaymentWalletError("unsafe")
      if (BigInt(exact.partialFee) > feeLimit)
        throw new PaymentWalletError("fee")
      if (tx.toHex() !== signedHex) throw new PaymentWalletError("unsafe")
    }
    await verifySignedFee()
    validatePaymentCall(intent, status)
    if (
      !isCurrent() ||
      !(await web3Accounts({ ss58Format: 42 })).some(
        (a) => a.address === account.address && a.meta.source === account.source
      )
    )
      throw new PaymentWalletError("changed")
    const hash = tx.hash.toHex()
    // The hint is durably recorded before sending; it never grants credits.
    await beforeBroadcast(hash)
    validatePaymentCall(intent, status)
    if (!isCurrent()) throw new PaymentWalletError("changed")
    await verifySignedFee()
    validatePaymentCall(intent, status)
    if (
      !isCurrent() ||
      !(await web3Accounts({ ss58Format: 42 })).some(
        (a) => a.address === account.address && a.meta.source === account.source
      )
    )
      throw new PaymentWalletError("changed")
    validatePaymentCall(intent, status)
    if (!isCurrent()) throw new PaymentWalletError("changed")
    await tx.send()
    return hash
  } finally {
    clearTimeout(timeout)
    if (api) await api.disconnect()
    else await provider.disconnect()
  }
}
