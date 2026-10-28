import type {
  LiveCryptoIntent,
  LiveCryptoStatus,
  WalletCall,
} from "@/api/liveCryptoPayments"

export const FINNEY_GENESIS =
  "0x2f0555cc76fc2840a25a6ea3b9637146806f1f44b090c175ffde2a7e5ab36c03"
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
    const fee = await tx.paymentInfo(account.address, { nonce: -1 })
    if (
      BigInt(fee.partialFee.toString()) > BigInt(intent.prepared!.quote.feeRao)
    )
      throw new PaymentWalletError("fee")
    validatePaymentCall(intent, status)
    if (!isCurrent()) throw new PaymentWalletError("changed")
    try {
      await tx.signAsync(account.address, {
        signer: injector.signer,
        nonce: -1,
        era: 64,
      })
    } catch {
      throw new PaymentWalletError("rejected")
    }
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
    await tx.send()
    return hash
  } finally {
    clearTimeout(timeout)
    if (api) await api.disconnect()
    else await provider.disconnect()
  }
}
