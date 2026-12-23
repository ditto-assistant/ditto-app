/**
 * Pay with TAO (DITTO-2803, Bittensor runtime 497), the steps the card runs:
 *
 * 1. The browser's payment key (an ed25519 API-key hotkey, `localKey.ts`)
 *    is linked to the Ditto account by signing a backend challenge.
 * 2. The person's wallet coldkey signs `mint_gamma(paymentKey, 118, rao,
 *    minGammaUnits, None)`: SN118 alpha is bought with the TAO and burned,
 *    and its dollar value lands as gamma in the payment key's deposit. The
 *    quote and its 95% minimum come from the backend; only when that request
 *    cannot reach the backend at all is the chain's runtime API asked.
 * 3. After successful inclusion, the payment key can sign the fee-free
 *    spend against the deposit at that block while the mint finalizes.
 *    Otherwise use the normal finalized read. Only after both finalize
 *    does the backend refresh confirm credit.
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
  type ChainGammaQuote,
  type ChainGammaStatus,
  fetchChainGammaQuote,
  fetchChainGammaStakeQuote,
  isNetworkFailure,
  refreshChainGamma,
} from "@/api/chainGamma"
import {
  sameWalletKey,
  type WalletAccount,
  type WalletTransactionSigner,
  walletTransactionSigner,
} from "@/lib/bittensorWallet"
import { getErrorStatus, isTerminalPollError } from "@/types/errors"
import {
  ChainGammaError,
  type DepositOnChain,
  SN118_NETUID,
  type StakePosition,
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

type TxProgress = (hash?: string) => void

/** What the payment steps need from the chain; faked in tests. */
export interface ChainGammaChain {
  mintFee(coldkey: string, mode: "tao" | "stake"): Promise<bigint>
  /** Withdrawable RAO before the transaction fee, keyed by wallet address. */
  balances(addresses: string[]): Promise<Map<string, bigint>>
  /**
   * Gamma units a mint of `amountRao` would credit now, from the runtime API.
   * Only a fallback for when the backend quote cannot be reached.
   */
  quote(amountRao: bigint): Promise<bigint>
  /** With a mint block, require an empty parent deposit. Null if absent or unsafe to use. */
  deposit(hotkey: string, blockHash?: string): Promise<DepositOnChain | null>
  /** Resolves when finalized; `onSubmitted` fires once the wallet signed. */
  mint(
    input: {
      coldkey: string
      signer: WalletTransactionSigner
      onSigned?: () => void
      /** Successful inclusion, or null if the node retracts the block. */
      onIncluded?: (blockHash: string | null) => void
      hotkey: string
      amountRao: bigint
      minAmountOut: bigint
    },
    onSubmitted?: TxProgress
  ): Promise<{ blockHash: string }>
  /** Like `quote`, for burning `amountAlpha` of SN118 stake. Fallback only. */
  quoteWithStake(amountAlpha: bigint): Promise<bigint>
  /**
   * The coldkey's SN118 stake positions, largest first, leaving out
   * `excludeHotkeys` (payment keys are never a stake origin).
   */
  stakePositions(
    coldkey: string,
    excludeHotkeys: readonly string[]
  ): Promise<StakePosition[]>
  /** `mint_gamma_with_stake`, signed by the wallet's coldkey. */
  mintWithStake(
    input: {
      coldkey: string
      signer: WalletTransactionSigner
      onSigned?: () => void
      /** The payment key whose deposit is credited (destination). */
      hotkey: string
      /** The validator hotkey the burned stake is on. */
      originHotkey: string
      amountAlpha: bigint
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
  /** The backend's quote; 409/503 are answers, not network failures. */
  backendQuote(amountRao: bigint): Promise<ChainGammaQuote>
  /** The backend's quote for burning stake (`?amountAlpha=`). */
  backendStakeQuote(amountAlpha: bigint): Promise<ChainGammaQuote>
  /** Overrideable wait for the post-spend credit poll (tests inject fast clocks). */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
  /** Overrideable wall clock in ms for the post-spend credit wait bound. */
  now?: () => number
  /** Overrideable maximum wait in ms after spend_gamma finalizes (default 2 min). */
  creditWaitMs?: number
  /** Overrideable backoff schedule in ms between post-spend refreshes. */
  creditPollDelaysMs?: readonly number[]
  /** Overrideable interval in ms for quiet background refreshes after the active wait expires. */
  backgroundPollMs?: number
}

/**
 * Facts recorded as soon as `spend_gamma` finalizes on chain, before the
 * backend refresh confirms the credit. Used to verify credit arrival and to
 * suppress stale "waiting to be added / Finish" UI for a deposit this session
 * already spent.
 */
export type FinalizedSpend = {
  keyAddress: string
  spentUnits: bigint
  baselineCreditedUnits: bigint
  baselineKeyCreditedUnits: bigint
  /**
   * Highest known deposit balance on `keyAddress` right before `spend_gamma`.
   * A lagging status reporting a deposit at or below this figure is the same
   * pre-spend deposit and must not be surfaced as Finish.
   */
  preSpendDepositUnits: bigint
  /** Wall-clock ms when `spend_gamma` finalized. */
  finalizedAt: number
  /** True once a status or refresh confirmed the account's credit grew. */
  credited?: boolean
  /**
   * True once a chain-available status read saw the deposit drop by at least
   * `spentUnits`, meaning any later spendable deposit on this key is a new mint.
   */
  depositSeenCleared?: boolean
}

export type PaymentCallbacks = {
  onSigned?: () => void
  onSubmitted?: TxProgress
  onPhase?: (phase: PaymentPhase) => void
  /** Fires once a new mint finalizes on chain (clears stale spend tracking for that key). */
  onMintFinalized?: (keyAddress: string) => void
  /** Fires right after `spend_gamma` finalizes on chain, before crediting polls. */
  onSpendFinalized?: (spend: FinalizedSpend) => void
  /** Cancels the post-spend refresh wait (never aborts an on-chain tx). */
  signal?: AbortSignal
}

export type PaymentPhaseInput =
  | ((phase: PaymentPhase) => void)
  | PaymentCallbacks

export type PaymentResult = {
  /** Latest status read from the backend; null when refresh failed (429, offline) or feature is off. */
  status: ChainGammaStatus | null
  /** Units submitted in `spend_gamma`. */
  spentUnits: bigint
  /**
   * True only once a refresh observed the account's credited total grow for
   * this spend. Never true while `creditedUnits` is unchanged.
   */
  credited: boolean
  /** Real credited growth observed once `credited` is true; 0n otherwise. */
  creditedUnits: bigint
  /** Payment key address whose spend finalized. */
  paymentKeyAddress: string
  /** Finalized-spend facts for session suppression and quiet background polling. */
  finalizedSpend: FinalizedSpend
}

/** Bounded post-spend polling budget (~2 minutes). */
export const CREDIT_POLL_TIMEOUT_MS = 120_000
/**
 * Backoff between post-spend refreshes. The backend allows a burst of 4 then
 * 1 refresh every 5 s (`Retry-After: 5`), and Bittensor blocks finalize ~12 s
 * apart, so we probe quickly once then pace at >= 5 s up to 12 s.
 */
export const CREDIT_POLL_DELAYS_MS: readonly number[] = [
  3_000, 5_000, 6_000, 8_000, 10_000, 12_000,
]
/** Documented minimum backoff after a 429 on `POST /api/v5/chain-gamma/refresh`. */
export const CREDIT_RATE_LIMIT_FLOOR_MS = 5_000
const CREDIT_RATE_LIMIT_CAP_MS = 15_000
const MAX_CREDIT_POLL_ATTEMPTS = 24
/** Quiet background poll cadence after the active wait bound expires. */
export const BACKGROUND_CREDIT_POLL_MS = 15_000
/** How long a session remembers a finalized spend before letting a deposit resurface. */
export const FINALIZED_SPEND_TTL_MS = 15 * 60_000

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
  backendQuote: fetchChainGammaQuote,
  backendStakeQuote: fetchChainGammaStakeQuote,
}

/** What a mint is paid with: TAO, or SN118 alpha already staked. */
export type MintSource =
  | { kind: "tao"; amountRao: bigint }
  | { kind: "stake"; amountAlpha: bigint }

/**
 * The quote a mint uses: the backend's, with its minGammaUnits as
 * min_amount_out. The chain's runtime API is asked only when the backend
 * request failed on the network; a refusal (409 mint unavailable, 503 chain
 * unavailable) is shown as it is.
 */
async function quoteMint(
  deps: Pick<PaymentDeps, "backendQuote" | "backendStakeQuote">,
  source: MintSource,
  chainFor: () => Promise<ChainGammaChain>
): Promise<ChainGammaQuote> {
  let quote: ChainGammaQuote
  try {
    quote =
      source.kind === "tao"
        ? await deps.backendQuote(source.amountRao)
        : await deps.backendStakeQuote(source.amountAlpha)
  } catch (error) {
    if (!isNetworkFailure(error)) throw error
    const chain = await chainFor()
    const gammaUnits =
      source.kind === "tao"
        ? await chain.quote(source.amountRao)
        : await chain.quoteWithStake(source.amountAlpha)
    quote = { gammaUnits, minGammaUnits: minAmountOut(gammaUnits) }
  }
  if (
    quote.gammaUnits <= 0n ||
    quote.minGammaUnits <= 0n ||
    quote.minGammaUnits > quote.gammaUnits
  ) {
    throw new ChainGammaError("chain_gamma_quote_failed")
  }
  return quote
}

function spendableFrom(balance: bigint, spendable: bigint): bigint {
  if (!spendAllowed(spendable, balance)) {
    throw new ChainGammaError(
      balance === 0n ? "chain_gamma_no_deposit" : "chain_gamma_spend_too_small"
    )
  }
  return spendable
}

/**
 * The amount to spend, from fresh reads only: the backend's refresh (the
 * deposit at the finalized head), then the runtime API from this browser.
 * Never the card's cached status, which can be stale either way.
 *
 * A spendable refreshed deposit is used as is. Otherwise the chain is asked,
 * since a refreshed zero can be a stale read, and a working chain read
 * decides.
 *
 * - Finish (`afterMint: false`): when the chain can't be read either, the
 *   refreshed (fresh, not cached) answer refuses; with no fresh answer at
 *   all it is `chain_gamma_unavailable`.
 * - After a finalized mint: the TAO is spent and the deposit exists, so an
 *   unreadable deposit or a zero chain balance is
 *   `chain_gamma_deposit_unreadable` ("went through, use Finish"), never
 *   "too little" or "nothing to finish".
 */
export type SpendCreditEvaluation = {
  /** True only when `status` confirms this spend was actually credited. */
  credited: boolean
  /** Real credited growth since the pre-spend baseline (0n when unchanged). */
  creditedUnits: bigint
  /** True when a chain-available status read shows the deposit no longer holds the spent units. */
  depositCleared: boolean
}

function isDepositClearedForSpend(
  status: ChainGammaStatus,
  spend: Pick<
    FinalizedSpend,
    "keyAddress" | "spentUnits" | "preSpendDepositUnits"
  >
): boolean {
  if (!status.chainAvailable) return false
  const linked = linkedKeyFor(status, { address: spend.keyAddress })
  if (!linked) return false
  const deposit = linked.deposit
  if (!deposit) return true
  const balance = parseUnitsString(deposit.balanceUnits) ?? 0n
  const expectedRemaining =
    spend.preSpendDepositUnits > spend.spentUnits
      ? spend.preSpendDepositUnits - spend.spentUnits
      : 0n
  return balance <= expectedRemaining
}

/**
 * Checks whether a refreshed status confirms that a finalized spend has
 * actually been credited to the Ditto account.
 *
 * Credited is NEVER true while credited units are unchanged: even if the
 * deposit looks empty (for example when the price guard paused or rolled back
 * crediting to an older common block), the account balance has not moved yet.
 */
export function evaluateSpendCredit(
  status: ChainGammaStatus,
  spend: Pick<
    FinalizedSpend,
    | "keyAddress"
    | "spentUnits"
    | "baselineCreditedUnits"
    | "baselineKeyCreditedUnits"
    | "preSpendDepositUnits"
  >
): SpendCreditEvaluation {
  const currentCredited = parseUnitsString(status.creditedUnits) ?? 0n
  const accountDelta =
    currentCredited > spend.baselineCreditedUnits
      ? currentCredited - spend.baselineCreditedUnits
      : 0n
  const linked = linkedKeyFor(status, { address: spend.keyAddress })
  const currentKeyCredited = linked
    ? (parseUnitsString(linked.creditedUnits) ?? 0n)
    : 0n
  const keyDelta =
    currentKeyCredited > spend.baselineKeyCreditedUnits
      ? currentKeyCredited - spend.baselineKeyCreditedUnits
      : 0n
  const hasOtherKeys = status.keys.some(
    (candidate) => !sameWalletKey(candidate.address, spend.keyAddress)
  )
  const creditedUnits =
    linked && hasOtherKeys ? keyDelta : keyDelta > 0n ? keyDelta : accountDelta
  const depositCleared = isDepositClearedForSpend(status, spend)
  if (accountDelta <= 0n || creditedUnits <= 0n) {
    return { credited: false, creditedUnits: 0n, depositCleared }
  }
  const uncredited = parseUnitsString(linked?.uncreditedUnits) ?? 0n
  const minExpected = minAmountOut(spend.spentUnits)
  const grewBySpent =
    minExpected > 0n
      ? creditedUnits >= minExpected
      : creditedUnits >= spend.spentUnits
  return {
    credited: grewBySpent || (depositCleared && uncredited === 0n),
    creditedUnits,
    depositCleared,
  }
}

/**
 * True when `key`'s reported deposit is only the stale pre-spend snapshot of a
 * spend this session already finalized, so the card must not show a false
 * "Finish" recovery prompt or "Payment needs attention" badge.
 */
export function isStaleFinalizedDeposit(
  key: ChainGammaKey | undefined,
  spend: FinalizedSpend | null | undefined,
  now: number = Date.now()
): boolean {
  if (!key?.deposit || !spend) return false
  if (spend.depositSeenCleared) return false
  if (!sameWalletKey(key.address, spend.keyAddress)) return false
  if (now - spend.finalizedAt > FINALIZED_SPEND_TTL_MS) return false
  const balance = parseUnitsString(key.deposit.balanceUnits) ?? 0n
  if (balance <= 0n) return false
  // A strictly larger balance means a new mint landed on top of the deposit.
  if (balance > spend.preSpendDepositUnits) return false
  const expectedRemaining =
    spend.preSpendDepositUnits > spend.spentUnits
      ? spend.preSpendDepositUnits - spend.spentUnits
      : 0n
  return balance > expectedRemaining
}

const FINALIZED_SPEND_STORAGE_PREFIX = "ditto.chainGammaFinalizedSpend:"

function finalizedSpendStorageKey(uid: string): string {
  return `${FINALIZED_SPEND_STORAGE_PREFIX}${uid}`
}

export function loadFinalizedSpend(
  uid: string,
  now: number = Date.now()
): FinalizedSpend | null {
  if (!uid) return null
  try {
    if (typeof sessionStorage === "undefined") return null
    const raw = sessionStorage.getItem(finalizedSpendStorageKey(uid))
    if (!raw) return null
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (
      !parsed ||
      typeof parsed !== "object" ||
      typeof parsed.keyAddress !== "string" ||
      !parsed.keyAddress ||
      typeof parsed.finalizedAt !== "number" ||
      !Number.isFinite(parsed.finalizedAt)
    ) {
      sessionStorage.removeItem(finalizedSpendStorageKey(uid))
      return null
    }
    if (now - parsed.finalizedAt > FINALIZED_SPEND_TTL_MS) {
      sessionStorage.removeItem(finalizedSpendStorageKey(uid))
      return null
    }
    const spentUnits = parseUnitsString(
      typeof parsed.spentUnits === "string" ? parsed.spentUnits : null
    )
    const baselineCreditedUnits = parseUnitsString(
      typeof parsed.baselineCreditedUnits === "string"
        ? parsed.baselineCreditedUnits
        : null
    )
    const baselineKeyCreditedUnits = parseUnitsString(
      typeof parsed.baselineKeyCreditedUnits === "string"
        ? parsed.baselineKeyCreditedUnits
        : null
    )
    const preSpendDepositUnits = parseUnitsString(
      typeof parsed.preSpendDepositUnits === "string"
        ? parsed.preSpendDepositUnits
        : null
    )
    if (
      spentUnits === null ||
      spentUnits <= 0n ||
      baselineCreditedUnits === null ||
      baselineKeyCreditedUnits === null ||
      preSpendDepositUnits === null
    ) {
      sessionStorage.removeItem(finalizedSpendStorageKey(uid))
      return null
    }
    return {
      keyAddress: parsed.keyAddress,
      spentUnits,
      baselineCreditedUnits,
      baselineKeyCreditedUnits,
      preSpendDepositUnits,
      finalizedAt: parsed.finalizedAt,
      credited: parsed.credited === true,
      depositSeenCleared: parsed.depositSeenCleared === true,
    }
  } catch {
    return null
  }
}

export function saveFinalizedSpend(uid: string, spend: FinalizedSpend): void {
  if (!uid) return
  try {
    if (typeof sessionStorage === "undefined") return
    sessionStorage.setItem(
      finalizedSpendStorageKey(uid),
      JSON.stringify({
        keyAddress: spend.keyAddress,
        spentUnits: spend.spentUnits.toString(),
        baselineCreditedUnits: spend.baselineCreditedUnits.toString(),
        baselineKeyCreditedUnits: spend.baselineKeyCreditedUnits.toString(),
        preSpendDepositUnits: spend.preSpendDepositUnits.toString(),
        finalizedAt: spend.finalizedAt,
        credited: spend.credited === true,
        depositSeenCleared: spend.depositSeenCleared === true,
      })
    )
  } catch {
    // Ignore storage errors in restricted environments.
  }
}

export function clearFinalizedSpend(uid: string): void {
  if (!uid) return
  try {
    if (typeof sessionStorage === "undefined") return
    sessionStorage.removeItem(finalizedSpendStorageKey(uid))
  } catch {
    // Ignore storage errors in restricted environments.
  }
}

/** Abortable delay shared by active credit polling and quiet background polling. */
export function sleepAbortable(
  ms: number,
  signal?: AbortSignal
): Promise<void> {
  if (ms <= 0 || signal?.aborted) return Promise.resolve()
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort)
      resolve()
    }, ms)
    signal?.addEventListener("abort", onAbort, { once: true })
  })
}

function readRetryAfterMs(error: unknown): number | null {
  if (!error || typeof error !== "object") return null
  const record = error as {
    retryAfterMs?: unknown
    payload?: { retryAfterMs?: unknown }
  }
  const raw =
    typeof record.retryAfterMs === "number"
      ? record.retryAfterMs
      : typeof record.payload?.retryAfterMs === "number"
        ? record.payload.retryAfterMs
        : null
  return raw !== null && Number.isFinite(raw) && raw > 0 ? raw : null
}

function errorHttpStatus(error: unknown): number | undefined {
  const known = getErrorStatus(error)
  if (known !== undefined) return known
  if (
    error &&
    typeof error === "object" &&
    "status" in error &&
    typeof (error as { status?: unknown }).status === "number"
  ) {
    return (error as { status: number }).status
  }
  return undefined
}

/**
 * Delay before the next refresh after a failed poll attempt. Respects 429
 * rate limiting (`Retry-After` / `retryAfterMs`, minimum 5 s, escalating up
 * to 15 s on consecutive 429s).
 */
export function nextRefreshDelayAfterError(
  error: unknown,
  baseDelayMs: number,
  rateLimitStreak: number
): { delayMs: number; rateLimitStreak: number } {
  if (errorHttpStatus(error) === 429) {
    const nextStreak = rateLimitStreak + 1
    const retryAfterMs = readRetryAfterMs(error)
    const floor = Math.min(
      CREDIT_RATE_LIMIT_FLOOR_MS * nextStreak,
      CREDIT_RATE_LIMIT_CAP_MS
    )
    return {
      delayMs: Math.max(baseDelayMs, floor, retryAfterMs ?? 0),
      rateLimitStreak: nextStreak,
    }
  }
  return { delayMs: baseDelayMs, rateLimitStreak: 0 }
}

function normalizeCallbacks(input: PaymentPhaseInput): PaymentCallbacks {
  return typeof input === "function" ? { onPhase: input } : input
}

function maxBigInt(a: bigint, b: bigint): bigint {
  return a >= b ? a : b
}

type SpendableSnapshot = {
  units: bigint
  balance: bigint
  baselineCreditedUnits: bigint
  baselineKeyCreditedUnits: bigint
}

function creditBaseline(
  status: ChainGammaStatus,
  fresh: ChainGammaStatus | null,
  key: LocalPaymentKey
) {
  const initialCredited = parseUnitsString(status.creditedUnits) ?? 0n
  const freshCredited = parseUnitsString(fresh?.creditedUnits) ?? 0n
  const baselineCreditedUnits = maxBigInt(initialCredited, freshCredited)

  const initialKeyCredited =
    parseUnitsString(linkedKeyFor(status, key)?.creditedUnits) ?? 0n
  const freshKeyCredited = fresh
    ? (parseUnitsString(linkedKeyFor(fresh, key)?.creditedUnits) ?? 0n)
    : 0n
  const baselineKeyCreditedUnits = maxBigInt(
    initialKeyCredited,
    freshKeyCredited
  )

  return { baselineCreditedUnits, baselineKeyCreditedUnits }
}

async function spendableNow(
  deps: PaymentDeps,
  chain: ChainGammaChain,
  status: ChainGammaStatus,
  key: LocalPaymentKey,
  options: { afterMint: boolean }
): Promise<SpendableSnapshot> {
  const fresh = await deps.refresh().catch(() => null)
  const { baselineCreditedUnits, baselineKeyCreditedUnits } = creditBaseline(
    status,
    fresh,
    key
  )
  const live = fresh ? linkedKeyFor(fresh, key)?.deposit : undefined
  const refreshed = live
    ? {
        balance: parseUnitsString(live.balanceUnits) ?? 0n,
        spendable: parseUnitsString(live.spendableUnits) ?? 0n,
      }
    : null
  if (refreshed && spendAllowed(refreshed.spendable, refreshed.balance)) {
    return {
      units: refreshed.spendable,
      balance: refreshed.balance,
      baselineCreditedUnits,
      baselineKeyCreditedUnits,
    }
  }
  const onChain = await chain.deposit(key.address).catch(() => null)
  if (onChain) {
    if (options.afterMint && onChain.balance === 0n) {
      throw new ChainGammaError("chain_gamma_deposit_unreadable")
    }
    return {
      units: spendableFrom(onChain.balance, onChain.spendable),
      balance: onChain.balance,
      baselineCreditedUnits,
      baselineKeyCreditedUnits,
    }
  }
  // Finish only: the refreshed answer is fresh, and it was not spendable.
  if (!options.afterMint && refreshed) {
    return {
      units: spendableFrom(refreshed.balance, refreshed.spendable),
      balance: refreshed.balance,
      baselineCreditedUnits,
      baselineKeyCreditedUnits,
    }
  }
  throw new ChainGammaError(
    options.afterMint
      ? "chain_gamma_deposit_unreadable"
      : "chain_gamma_unavailable"
  )
}

async function spendOnChain(
  deps: PaymentDeps,
  chain: ChainGammaChain,
  status: ChainGammaStatus,
  key: LocalPaymentKey,
  spendable: SpendableSnapshot,
  callbacks: PaymentCallbacks,
  submitted?: Promise<ChainGammaError | null>
): Promise<FinalizedSpend> {
  if (!submitted) callbacks.onPhase?.("spending")
  if (submitted) {
    const failure = await submitted
    if (failure) throw failure
  } else
    await chain.spend({
      key,
      service: status.serviceHotkey!,
      units: spendable.units,
    })
  const now = deps.now ?? Date.now
  const finalizedSpend: FinalizedSpend = {
    keyAddress: key.address,
    spentUnits: spendable.units,
    baselineCreditedUnits: spendable.baselineCreditedUnits,
    baselineKeyCreditedUnits: spendable.baselineKeyCreditedUnits,
    preSpendDepositUnits: spendable.balance,
    finalizedAt: now(),
  }
  callbacks.onSpendFinalized?.(finalizedSpend)
  callbacks.onPhase?.("crediting")
  return finalizedSpend
}

async function waitForCredit(
  deps: PaymentDeps,
  finalizedSpend: FinalizedSpend,
  callbacks: PaymentCallbacks
): Promise<PaymentResult> {
  const now = deps.now ?? Date.now
  const sleep = deps.sleep ?? sleepAbortable
  const timeoutMs = deps.creditWaitMs ?? CREDIT_POLL_TIMEOUT_MS
  const delays =
    deps.creditPollDelaysMs && deps.creditPollDelaysMs.length > 0
      ? deps.creditPollDelaysMs
      : CREDIT_POLL_DELAYS_MS

  let lastStatus: ChainGammaStatus | null = null
  let attempt = 0
  let rateLimitStreak = 0
  let waitedMs = 0
  let depositSeenCleared = finalizedSpend.depositSeenCleared === true

  while (attempt < MAX_CREDIT_POLL_ATTEMPTS && !callbacks.signal?.aborted) {
    let delayMs: number
    try {
      const next = await deps.refresh()
      rateLimitStreak = 0
      if (next === null) {
        // Feature turned off (404): stop polling immediately.
        lastStatus = null
        break
      }
      lastStatus = next
      const evaluation = evaluateSpendCredit(next, finalizedSpend)
      if (evaluation.depositCleared) {
        depositSeenCleared = true
      }
      if (evaluation.credited) {
        callbacks.onPhase?.("done")
        return {
          status: next,
          spentUnits: finalizedSpend.spentUnits,
          credited: true,
          creditedUnits: evaluation.creditedUnits,
          paymentKeyAddress: finalizedSpend.keyAddress,
          finalizedSpend: {
            ...finalizedSpend,
            credited: true,
            depositSeenCleared,
          },
        }
      }
      delayMs = delays[Math.min(attempt, delays.length - 1)]!
    } catch (error) {
      if (isTerminalPollError(error)) {
        break
      }
      const baseDelay = delays[Math.min(attempt, delays.length - 1)]!
      const next = nextRefreshDelayAfterError(error, baseDelay, rateLimitStreak)
      delayMs = next.delayMs
      rateLimitStreak = next.rateLimitStreak
    }

    attempt++
    const elapsed = Math.max(now() - finalizedSpend.finalizedAt, waitedMs)
    const remaining = timeoutMs - elapsed
    if (remaining <= 0 || delayMs > remaining || callbacks.signal?.aborted) {
      break
    }
    await sleep(delayMs, callbacks.signal)
    waitedMs += delayMs
  }

  callbacks.onPhase?.("done")
  return {
    status: lastStatus,
    spentUnits: finalizedSpend.spentUnits,
    credited: false,
    creditedUnits: 0n,
    paymentKeyAddress: finalizedSpend.keyAddress,
    finalizedSpend: {
      ...finalizedSpend,
      credited: false,
      depositSeenCleared,
    },
  }
}

/** Mint with the wallet, then spend the deposit at Ditto and refresh. */
export async function payWithTao(
  input: {
    uid: string
    status: ChainGammaStatus
    account: WalletAccount
    amountRao: bigint
    reviewedMinimum?: bigint
  },
  onPhaseOrCallbacks: PaymentPhaseInput,
  deps: PaymentDeps = defaultPaymentDeps
): Promise<PaymentResult> {
  const callbacks = normalizeCallbacks(onPhaseOrCallbacks)
  const { status } = input
  if (paymentBlock(status)) {
    throw new ChainGammaError("chain_gamma_unavailable")
  }
  if (input.amountRao <= 0n) {
    throw new ChainGammaError("chain_gamma_quote_failed", "amount")
  }
  const endpoint = endpointOf(status)
  let chain: ChainGammaChain | null = null
  const chainFor = async () => (chain ??= await deps.connect(endpoint))
  let finalizedSpend: FinalizedSpend
  try {
    // Quote first: a refused mint should not link a key or open a wallet.
    const quote = await quoteMint(
      deps,
      { kind: "tao", amountRao: input.amountRao },
      chainFor
    )
    if (
      input.reviewedMinimum !== undefined &&
      quote.minGammaUnits < input.reviewedMinimum
    ) {
      throw new ChainGammaError("chain_gamma_quote_failed")
    }
    const key = await deps.loadOrCreateKey(input.uid)
    if (!linkedKeyFor(status, key)) {
      callbacks.onPhase?.("linking")
      await deps.linkKey(key)
    }
    const signer = await deps.transactionSigner(input.account)
    const connected = await chainFor()
    callbacks.signal?.throwIfAborted()
    callbacks.onPhase?.("wallet")
    // Never retry a submitted spend automatically, even if the node loses
    // its subscription. Finish can recover any remaining finalized deposit.
    const early: {
      spend?: {
        snapshot: SpendableSnapshot
        settled: Promise<ChainGammaError | null>
      }
    } = {}
    let sawInclusion = false
    let watching = true
    let inclusion: string | null = null
    const prepare = async (block: string) => {
      const deposit = await connected.deposit(key.address, block)
      if (
        !deposit ||
        deposit.balance < quote.minGammaUnits ||
        deposit.spendable !== deposit.balance ||
        deposit.balance <= 0n
      )
        return
      if (!watching || inclusion !== block) return
      const fresh = await deps.refresh()
      if (!watching || inclusion !== block || early.spend) return
      const units = deposit.balance
      const snapshot = {
        units,
        balance: units,
        ...creditBaseline(status, fresh, key),
      }
      early.spend = {
        snapshot,
        settled: connected
          .spend({ key, service: status.serviceHotkey!, units })
          .then(
            () => null,
            (error: unknown) =>
              error instanceof ChainGammaError &&
              error.code === "chain_gamma_key_missing"
                ? error
                : new ChainGammaError("chain_gamma_tx_pending")
          ),
      }
    }
    let mintFinalized = false
    try {
      await connected.mint(
        {
          coldkey: input.account.address,
          signer,
          onSigned: callbacks.onSigned,
          onIncluded(block) {
            if (!watching || early.spend || inclusion === block) return
            inclusion = block
            if (block) sawInclusion = true
            if (block)
              void prepare(block).catch(() => {
                // Optional read failed. Fall back to the finalized path.
              })
          },
          hotkey: key.address,
          amountRao: input.amountRao,
          minAmountOut: quote.minGammaUnits,
        },
        (hash) => {
          callbacks.onSubmitted?.(hash)
          callbacks.onPhase?.("minting")
        }
      )
      mintFinalized = true
    } catch (error) {
      // A finalized spend is independently reconcilable even when the
      // node loses the mint subscription. Never claim mint finality here.
      const failure = await early.spend?.settled
      if (failure?.code === "chain_gamma_tx_pending") throw failure
      if (failure !== null) {
        // No spend was signed. A lost mint subscription after inclusion
        // still needs recovery, even when the spend key was missing.
        if (
          !sawInclusion ||
          (error instanceof ChainGammaError &&
            [
              "chain_gamma_tx_dropped",
              "chain_gamma_tx_failed",
              "chain_gamma_insufficient_balance",
              "chain_gamma_wallet_timeout",
            ].includes(error.code))
        )
          throw error
        throw new ChainGammaError("chain_gamma_tx_pending")
      }
    } finally {
      watching = false
    }
    if (mintFinalized) {
      callbacks.onMintFinalized?.(key.address)
      callbacks.onPhase?.("minted")
    }
    const spendable =
      early.spend?.snapshot ??
      (await spendableNow(deps, connected, status, key, {
        afterMint: true,
      }))
    finalizedSpend = await spendOnChain(
      deps,
      connected,
      status,
      key,
      spendable,
      callbacks,
      early.spend?.settled
    )
  } finally {
    await (chain as ChainGammaChain | null)?.disconnect()
  }
  return await waitForCredit(deps, finalizedSpend, callbacks)
}

/**
 * Hotkeys that are never a stake origin: this browser's payment key and
 * every payment key linked to the account.
 */
export function paymentKeyHotkeys(
  status: ChainGammaStatus,
  local: Pick<LocalPaymentKey, "address"> | null
): string[] {
  return [
    ...(local ? [local.address] : []),
    ...status.keys.map((key) => key.address),
  ]
}

/**
 * Use $DITTO already held: burn SN118 stake on `originHotkey` into gamma at
 * this browser's payment key (`mint_gamma_with_stake`, signed by the
 * coldkey), then spend and credit exactly as a TAO payment does.
 */
export async function payWithStake(
  input: {
    uid: string
    status: ChainGammaStatus
    account: WalletAccount
    originHotkey: string
    amountAlpha: bigint
    reviewedMinimum?: bigint
  },
  onPhaseOrCallbacks: PaymentPhaseInput,
  deps: PaymentDeps = defaultPaymentDeps
): Promise<PaymentResult> {
  const callbacks = normalizeCallbacks(onPhaseOrCallbacks)
  const { status } = input
  if (paymentBlock(status)) {
    throw new ChainGammaError("chain_gamma_unavailable")
  }
  if (input.amountAlpha <= 0n) {
    throw new ChainGammaError("chain_gamma_quote_failed", "amount")
  }
  // A payment key is never the origin, before anything else happens.
  if (
    status.keys.some((key) => sameWalletKey(key.address, input.originHotkey))
  ) {
    throw new ChainGammaError("chain_gamma_stake_origin_invalid")
  }
  const endpoint = endpointOf(status)
  let chain: ChainGammaChain | null = null
  const chainFor = async () => (chain ??= await deps.connect(endpoint))
  let finalizedSpend: FinalizedSpend
  try {
    const quote = await quoteMint(
      deps,
      { kind: "stake", amountAlpha: input.amountAlpha },
      chainFor
    )
    if (
      input.reviewedMinimum !== undefined &&
      quote.minGammaUnits < input.reviewedMinimum
    )
      throw new ChainGammaError("chain_gamma_quote_failed")
    const key = await deps.loadOrCreateKey(input.uid)
    if (sameWalletKey(key.address, input.originHotkey)) {
      throw new ChainGammaError("chain_gamma_stake_origin_invalid")
    }
    const connected = await chainFor()
    // The backend quote reads no stake: check the position now. The chain
    // burns at most what is staked, which would then miss min_amount_out.
    const position = (
      await connected.stakePositions(
        input.account.address,
        paymentKeyHotkeys(status, key)
      )
    ).find((candidate) => sameWalletKey(candidate.hotkey, input.originHotkey))
    if (!position || position.alphaUnits < input.amountAlpha) {
      throw new ChainGammaError("chain_gamma_stake_too_low")
    }
    if (!linkedKeyFor(status, key)) {
      callbacks.onPhase?.("linking")
      await deps.linkKey(key)
    }
    const signer = await deps.transactionSigner(input.account)
    callbacks.signal?.throwIfAborted()
    callbacks.onPhase?.("wallet")
    await connected.mintWithStake(
      {
        coldkey: input.account.address,
        signer,
        onSigned: callbacks.onSigned,
        hotkey: key.address,
        originHotkey: position.hotkey,
        amountAlpha: input.amountAlpha,
        minAmountOut: quote.minGammaUnits,
      },
      (hash) => {
        callbacks.onSubmitted?.(hash)
        callbacks.onPhase?.("minting")
      }
    )
    callbacks.onMintFinalized?.(key.address)
    callbacks.onPhase?.("minted")
    const spendable = await spendableNow(deps, connected, status, key, {
      afterMint: true,
    })
    finalizedSpend = await spendOnChain(
      deps,
      connected,
      status,
      key,
      spendable,
      callbacks
    )
  } finally {
    await (chain as ChainGammaChain | null)?.disconnect()
  }
  return await waitForCredit(deps, finalizedSpend, callbacks)
}

/**
 * Spend a deposit a closed tab left behind, from this browser's payment key.
 * Throws `chain_gamma_key_missing` when this browser does not hold it and
 * `chain_gamma_nothing_pending` when it does but nothing waits to be spent.
 */
export async function finishPendingDeposit(
  input: { uid: string; status: ChainGammaStatus },
  onPhaseOrCallbacks: PaymentPhaseInput,
  deps: PaymentDeps = defaultPaymentDeps
): Promise<PaymentResult> {
  const callbacks = normalizeCallbacks(onPhaseOrCallbacks)
  const { status } = input
  if (paymentBlock(status)) {
    throw new ChainGammaError("chain_gamma_unavailable")
  }
  const key = await deps.loadKey(input.uid)
  if (!key) throw new ChainGammaError("chain_gamma_key_missing")
  const pending = pendingDeposit(status, key)
  if (!pending) throw new ChainGammaError("chain_gamma_nothing_pending")
  const chain = await deps.connect(endpointOf(status))
  let finalizedSpend: FinalizedSpend
  try {
    const spendable = await spendableNow(deps, chain, status, key, {
      afterMint: false,
    })
    finalizedSpend = await spendOnChain(
      deps,
      chain,
      status,
      key,
      spendable,
      callbacks
    )
  } finally {
    await chain.disconnect()
  }
  return await waitForCredit(deps, finalizedSpend, callbacks)
}

/**
 * A live quote for the amount field: the backend's, with the chain (one
 * shared connection, opened only if needed) as the network-failure fallback.
 */
export function createQuoter(
  endpoint: ChainEndpoint,
  deps: Pick<
    PaymentDeps,
    "backendQuote" | "backendStakeQuote" | "connect"
  > = defaultPaymentDeps
) {
  let chain: Promise<ChainGammaChain> | null = null
  const chainFor = () => {
    if (!chain) {
      chain = deps.connect(endpoint)
      chain.catch(() => {
        chain = null
      })
    }
    return chain
  }
  return {
    quote: (source: MintSource): Promise<ChainGammaQuote> =>
      quoteMint(deps, source, chainFor),
    mintFee: async (coldkey: string, mode: "tao" | "stake") =>
      (await chainFor()).mintFee(coldkey, mode),
    balances: async (addresses: string[]) =>
      (await chainFor()).balances(addresses),
    stakePositions: async (
      coldkey: string,
      excludeHotkeys: readonly string[]
    ): Promise<StakePosition[]> =>
      (await chainFor()).stakePositions(coldkey, excludeHotkeys),
    async close(): Promise<void> {
      const pending = chain
      chain = null
      if (pending) await (await pending.catch(() => null))?.disconnect()
    },
  }
}
