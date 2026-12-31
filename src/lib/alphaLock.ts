/**
 * Lock to subscribe (DITTO-5006): what a lock of a given size gives, and the
 * wallet transaction that makes one. Alpha is in chain units (1e9 per alpha);
 * usage is in credit units (1e9 per US dollar).
 *
 * The backend decides the plan from the finalized chain. `lockOffer` mirrors
 * its arithmetic only so the card can say what an amount gives before anyone
 * signs.
 */
import type { AlphaLockStatus } from "@/api/alphaLock"
import type { WalletTransactionSigner } from "@/lib/bittensorWallet"
import type { ChainEndpoint } from "@/lib/chainGamma/payment"

const UNITS = 1_000_000_000n

export interface AlphaLockChain {
  /** All the alpha the coldkey stakes on the subnet, locked or not. */
  stakedUnits(coldkey: string): Promise<bigint>
  /** What the coldkey has locked to this hotkey now. */
  lockedUnits(coldkey: string, hotkey: string): Promise<bigint>
  /**
   * Locks `addUnits` more to `hotkey` and makes the lock permanent, in one
   * signature. Resolves when finalized.
   */
  lock(
    input: {
      coldkey: string
      signer: WalletTransactionSigner
      hotkey: string
      addUnits: bigint
    },
    onSubmitted?: () => void
  ): Promise<{ blockHash: string }>
  disconnect(): Promise<void>
}

export class AlphaLockError extends Error {
  constructor(
    readonly code:
      | "alpha_lock_chain_unavailable"
      | "alpha_lock_other_hotkey"
      | "alpha_lock_not_enough_stake"
      | "alpha_lock_no_fee"
      | "alpha_lock_wallet_not_here"
      | "alpha_lock_wallet_timeout"
      | "alpha_lock_tx_failed"
      | "alpha_lock_tx_pending"
  ) {
    super(code)
    this.name = "AlphaLockError"
  }
}

/**
 * The transaction helpers are shared with Pay with TAO, and their errors talk
 * about payments. Say what happened to a lock instead.
 */
export function asLockError(error: unknown): unknown {
  const { code, detail } = (error ?? {}) as { code?: string; detail?: string }
  if (!code?.startsWith("chain_gamma_")) return error
  if (/LockHotkeyMismatch/i.test(detail ?? ""))
    return new AlphaLockError("alpha_lock_other_hotkey")
  if (
    code === "chain_gamma_stake_too_low" ||
    /NotEnoughStake|InsufficientStake/i.test(detail ?? "")
  )
    return new AlphaLockError("alpha_lock_not_enough_stake")
  switch (code) {
    case "chain_gamma_insufficient_balance":
      return new AlphaLockError("alpha_lock_no_fee")
    case "chain_gamma_tx_pending":
      return new AlphaLockError("alpha_lock_tx_pending")
    case "chain_gamma_wallet_timeout":
      return new AlphaLockError("alpha_lock_wallet_timeout")
    case "chain_gamma_tx_failed":
    case "chain_gamma_tx_dropped":
      return new AlphaLockError("alpha_lock_tx_failed")
    default:
      return new AlphaLockError("alpha_lock_chain_unavailable")
  }
}

export type LockOffer = {
  planKey: "solo" | "pro"
  name: string
  usageUnits: bigint
}

/** The most this account can lock and have count. */
export function maxLockUnits(status: AlphaLockStatus): bigint {
  const max = BigInt(status.maxRao)
  const room = BigInt(status.roomRao)
  return room < max ? room : max
}

/** What locking `units` in total gives, or null below the smallest tier. */
export function lockOffer(
  status: AlphaLockStatus,
  units: bigint
): LockOffer | null {
  const counted = units < maxLockUnits(status) ? units : maxLockUnits(status)
  const tier = status.tiers
    .filter((candidate) => BigInt(candidate.lockRao) <= counted)
    .sort((a, b) => (BigInt(a.lockRao) < BigInt(b.lockRao) ? 1 : -1))[0]
  if (!tier) return null
  const steps = (counted - BigInt(tier.lockRao)) / BigInt(status.stepRao)
  return {
    planKey: tier.planKey,
    name: tier.name,
    usageUnits:
      BigInt(tier.monthlyUsageUnits) + steps * BigInt(status.stepUsageUnits),
  }
}

/** "3,000" or "3,000.5": alpha for reading, cut to two decimals. */
export function formatAlpha(units: bigint): string {
  const hundredths = (units * 100n) / UNITS
  return (Number(hundredths) / 100).toLocaleString("en-US", {
    maximumFractionDigits: 2,
  })
}

/** "$18": credit units as whole dollars, or with cents when there are any. */
export function formatUsage(units: bigint): string {
  const dollars = Number((units + 5_000_000n) / 10_000_000n) / 100
  return dollars.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: Number.isInteger(dollars) ? 0 : 2,
  })
}

export type LockDeps = {
  connect(endpoint: ChainEndpoint): Promise<AlphaLockChain>
}

export const defaultLockDeps: LockDeps = {
  connect: async (endpoint) =>
    (await import("@/lib/chainGamma/polkadotChain")).connectAlphaLock(endpoint),
}

/**
 * Brings a wallet's lock with Ditto up to `targetUnits` and makes it
 * permanent. Reads the stake and the lock from the chain first: a lock that
 * cannot work never reaches the wallet, and one made elsewhere since the card
 * loaded is counted instead of locked again.
 */
export async function lockAlpha(
  status: AlphaLockStatus,
  input: {
    coldkey: string
    signer: WalletTransactionSigner
    targetUnits: bigint
  },
  deps: LockDeps = defaultLockDeps,
  onSubmitted?: () => void
): Promise<void> {
  let chain: AlphaLockChain | undefined
  let submitted = false
  try {
    chain = await deps.connect({
      rpcUrl: status.rpcUrl,
      genesisHash: status.genesisHash,
      netuid: status.netuid,
    })
    const [staked, locked] = await Promise.all([
      chain.stakedUnits(input.coldkey),
      chain.lockedUnits(input.coldkey, status.lockHotkey),
    ])
    if (staked < input.targetUnits)
      throw new AlphaLockError("alpha_lock_not_enough_stake")
    const add = input.targetUnits - locked
    await chain.lock(
      {
        coldkey: input.coldkey,
        signer: input.signer,
        hotkey: status.lockHotkey,
        addUnits: add > 0n ? add : 0n,
      },
      () => {
        submitted = true
        onSubmitted?.()
      }
    )
  } catch (error) {
    const known = asLockError(error)
    // Losing the node after the lock was sent says nothing about the lock.
    if (
      submitted &&
      (!(known instanceof AlphaLockError) ||
        known.code === "alpha_lock_chain_unavailable")
    )
      throw new AlphaLockError("alpha_lock_tx_pending")
    throw known
  } finally {
    await chain?.disconnect()
  }
}
