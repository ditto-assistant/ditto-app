/**
 * Pay with TAO (DITTO-2803, Bittensor runtime 497), the steps the card runs:
 *
 * 1. The browser's payment key (an ed25519 API-key hotkey, `localKey.ts`)
 *    is linked to the Ditto account by signing a backend challenge.
 * 2. The person's wallet coldkey signs `mint_gamma(paymentKey, 118, rao,
 *    95% of the quote, None)`: SN118 alpha is bought with the TAO and burned,
 *    and its dollar value lands as gamma in the payment key's deposit.
 * 3. Once that is finalized, the payment key signs the fee-free
 *    `spend_gamma(serviceHotkey, 118, spendable)`, and once that is
 *    finalized the backend refresh credits the account.
 *
 * If the tab closes between 2 and 3 the deposit keeps its gamma; status
 * shows it as spendable and `finishPendingDeposit` runs step 3 alone.
 *
 * Every dependency is injected so the steps are testable with a fake chain;
 * `defaultPaymentDeps` loads the real adapter with `import()`.
 */
import {
  createBittensorChallenge,
  verifyBittensorChallenge,
} from "@/api/bittensorAuth"
import {
  type ChainGammaKey,
  type ChainGammaStatus,
  refreshChainGamma,
} from "@/api/chainGamma"
import {
  sameWalletKey,
  type WalletAccount,
  type WalletTransactionSigner,
  walletTransactionSigner,
} from "@/lib/bittensorWallet"
import {
  ChainGammaError,
  type DepositOnChain,
  SN118_NETUID,
  trustedRpcUrl,
} from "./chainCodec"
import {
  loadLocalPaymentKey,
  loadOrCreateLocalPaymentKey,
  type LocalPaymentKey,
} from "./localKey"
import { minAmountOut, parseUnitsString, spendAllowed } from "./units"

export type ChainEndpoint = {
  rpcUrl: string
  genesisHash: string
  netuid: number
}

type TxProgress = () => void

/** What the payment steps need from the chain; faked in tests. */
export interface ChainGammaChain {
  /** Gamma units a mint of `amountRao` would credit now. */
  quote(amountRao: bigint): Promise<bigint>
  /** The deposit at `hotkey`, or null when there is none (or unreadable). */
  deposit(hotkey: string): Promise<DepositOnChain | null>
  /** Resolves when finalized; `onSubmitted` fires once the wallet signed. */
  mint(
    input: {
      coldkey: string
      signer: WalletTransactionSigner
      hotkey: string
      amountRao: bigint
      minAmountOut: bigint
    },
    onSubmitted?: TxProgress
  ): Promise<{ blockHash: string }>
  spend(
    input: { key: LocalPaymentKey; service: string; units: bigint },
    onSubmitted?: TxProgress
  ): Promise<{ blockHash: string }>
  disconnect(): Promise<void>
}

export type PaymentPhase =
  /** Linking this browser's payment key to the account. */
  | "linking"
  /** Waiting for the person to approve the mint in their wallet. */
  | "wallet"
  /** The mint is on its way into a block. */
  | "minting"
  /** The mint is final; the deposit holds the gamma. */
  | "minted"
  /** The payment key's spend is on its way. */
  | "spending"
  /** The spend is final; asking Ditto to credit it. */
  | "crediting"
  /** Credited (or, when refresh was refused, credited on the next scan). */
  | "done"

export type PaymentDeps = {
  loadOrCreateKey(uid: string): Promise<LocalPaymentKey>
  loadKey(uid: string): Promise<LocalPaymentKey | null>
  linkKey(key: LocalPaymentKey): Promise<void>
  connect(endpoint: ChainEndpoint): Promise<ChainGammaChain>
  transactionSigner(account: WalletAccount): Promise<WalletTransactionSigner>
  refresh(): Promise<ChainGammaStatus | null>
}

export type PaymentResult = {
  /** Status after the refresh; null when refresh failed (429, offline). */
  status: ChainGammaStatus | null
  spentUnits: bigint
}

/** The status' chain endpoint, checked: Opentensor wss host, Finney genesis. */
export function endpointOf(status: ChainGammaStatus): ChainEndpoint {
  return {
    rpcUrl: trustedRpcUrl(status.rpcUrl),
    genesisHash: status.genesisHash,
    netuid: status.netuid,
  }
}

/** Why the card cannot take a payment now, or null when it can. */
export type PaymentBlock = "unavailable" | "opening_soon" | null

export function paymentBlock(status: ChainGammaStatus): PaymentBlock {
  if (!status.chainAvailable) return "unavailable"
  if (
    !status.serviceHotkey ||
    status.servicePublished !== true ||
    status.gammaEnabled !== true ||
    status.netuid !== SN118_NETUID
  )
    return "opening_soon"
  return null
}

/** The linked key matching this browser's payment key, if linked. */
export function linkedKeyFor(
  status: ChainGammaStatus,
  key: Pick<LocalPaymentKey, "address"> | null
): ChainGammaKey | undefined {
  if (!key) return undefined
  return status.keys.find((linked) =>
    sameWalletKey(linked.address, key.address)
  )
}

/** A linked key whose deposit holds gamma that can be spent at Ditto now. */
export function pendingDeposit(
  status: ChainGammaStatus,
  key: Pick<LocalPaymentKey, "address"> | null
): ChainGammaKey | undefined {
  const linked = linkedKeyFor(status, key)
  const deposit = linked?.deposit
  if (!deposit) return undefined
  const spendable = parseUnitsString(deposit.spendableUnits) ?? 0n
  const balance = parseUnitsString(deposit.balanceUnits) ?? 0n
  return spendAllowed(spendable, balance) ? linked : undefined
}

async function linkLocalPaymentKey(key: LocalPaymentKey): Promise<void> {
  const challenge = await createBittensorChallenge({
    address: key.address,
    cryptoType: "ed25519",
    purpose: "link-deposit-key",
  })
  const signature = await key.sign(new TextEncoder().encode(challenge.message))
  await verifyBittensorChallenge(
    { challengeId: challenge.challengeId, signature },
    { purpose: "link-deposit-key" }
  )
}

export const defaultPaymentDeps: PaymentDeps = {
  loadOrCreateKey: (uid) => loadOrCreateLocalPaymentKey(uid),
  loadKey: loadLocalPaymentKey,
  linkKey: linkLocalPaymentKey,
  connect: async (endpoint) =>
    (await import("./polkadotChain")).connectChainGamma(endpoint),
  transactionSigner: walletTransactionSigner,
  refresh: refreshChainGamma,
}

/** The amount to spend: what the chain says is spendable, never above it. */
async function spendableNow(
  chain: ChainGammaChain,
  key: LocalPaymentKey,
  fallback: () => Promise<ChainGammaKey | undefined>
): Promise<bigint> {
  const onChain = await chain.deposit(key.address)
  if (onChain) {
    if (!spendAllowed(onChain.spendable, onChain.balance)) {
      throw new ChainGammaError(
        onChain.balance === 0n
          ? "chain_gamma_no_deposit"
          : "chain_gamma_spend_too_small"
      )
    }
    return onChain.spendable
  }
  // No deposit read from the runtime API: fall back to the backend's view.
  const deposit = (await fallback())?.deposit
  const spendable = parseUnitsString(deposit?.spendableUnits) ?? 0n
  const balance = parseUnitsString(deposit?.balanceUnits) ?? 0n
  if (!spendAllowed(spendable, balance)) {
    throw new ChainGammaError("chain_gamma_no_deposit")
  }
  return spendable
}

async function spendAndCredit(
  deps: PaymentDeps,
  chain: ChainGammaChain,
  status: ChainGammaStatus,
  key: LocalPaymentKey,
  units: bigint,
  onPhase: (phase: PaymentPhase) => void
): Promise<PaymentResult> {
  onPhase("spending")
  await chain.spend({ key, service: status.serviceHotkey!, units })
  onPhase("crediting")
  let next: ChainGammaStatus | null = null
  try {
    next = await deps.refresh()
  } catch {
    // The spend is final on chain; the backend's scan credits it anyway.
    next = null
  }
  onPhase("done")
  return { status: next, spentUnits: units }
}

/** Mint with the wallet, then spend the deposit at Ditto and refresh. */
export async function payWithTao(
  input: {
    uid: string
    status: ChainGammaStatus
    account: WalletAccount
    amountRao: bigint
  },
  onPhase: (phase: PaymentPhase) => void,
  deps: PaymentDeps = defaultPaymentDeps
): Promise<PaymentResult> {
  const { status } = input
  if (paymentBlock(status)) {
    throw new ChainGammaError("chain_gamma_unavailable")
  }
  if (input.amountRao <= 0n) {
    throw new ChainGammaError("chain_gamma_quote_failed", "amount")
  }
  const endpoint = endpointOf(status)
  const key = await deps.loadOrCreateKey(input.uid)
  if (!linkedKeyFor(status, key)) {
    onPhase("linking")
    await deps.linkKey(key)
  }
  const signer = await deps.transactionSigner(input.account)
  const chain = await deps.connect(endpoint)
  try {
    const quote = await chain.quote(input.amountRao)
    if (quote <= 0n) throw new ChainGammaError("chain_gamma_quote_failed")
    onPhase("wallet")
    await chain.mint(
      {
        coldkey: input.account.address,
        signer,
        hotkey: key.address,
        amountRao: input.amountRao,
        minAmountOut: minAmountOut(quote),
      },
      () => onPhase("minting")
    )
    onPhase("minted")
    const units = await spendableNow(chain, key, async () => {
      const fresh = await deps.refresh().catch(() => null)
      return fresh ? linkedKeyFor(fresh, key) : undefined
    })
    return await spendAndCredit(deps, chain, status, key, units, onPhase)
  } finally {
    await chain.disconnect()
  }
}

/**
 * Spend a deposit a closed tab left behind, from this browser's payment key.
 * Throws `chain_gamma_key_missing` when this browser does not hold it.
 */
export async function finishPendingDeposit(
  input: { uid: string; status: ChainGammaStatus },
  onPhase: (phase: PaymentPhase) => void,
  deps: PaymentDeps = defaultPaymentDeps
): Promise<PaymentResult> {
  const { status } = input
  if (paymentBlock(status)) {
    throw new ChainGammaError("chain_gamma_unavailable")
  }
  const key = await deps.loadKey(input.uid)
  const pending = key ? pendingDeposit(status, key) : undefined
  if (!key || !pending) throw new ChainGammaError("chain_gamma_key_missing")
  const chain = await deps.connect(endpointOf(status))
  try {
    const units = await spendableNow(chain, key, async () => pending)
    return await spendAndCredit(deps, chain, status, key, units, onPhase)
  } finally {
    await chain.disconnect()
  }
}

/** A live quote for the amount field, through one shared connection. */
export function createQuoter(
  endpoint: ChainEndpoint,
  connect: PaymentDeps["connect"] = defaultPaymentDeps.connect
) {
  let chain: Promise<ChainGammaChain> | null = null
  return {
    async quote(amountRao: bigint): Promise<bigint> {
      if (!chain) {
        chain = connect(endpoint)
        chain.catch(() => {
          chain = null
        })
      }
      return (await chain).quote(amountRao)
    },
    async close(): Promise<void> {
      const pending = chain
      chain = null
      if (pending) await (await pending.catch(() => null))?.disconnect()
    },
  }
}
