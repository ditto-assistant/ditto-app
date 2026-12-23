import { sameWalletKey } from "@/lib/bittensorWallet"

/**
 * Pure checks and decoders for the Pay with TAO chain adapter. Kept apart
 * from `polkadotChain.ts` so they are testable without loading `@polkadot/api`.
 */

/** Bittensor Finney (mainnet). */
export const FINNEY_GENESIS =
  "0x2f0555cc76fc2840a25a6ea3b9637146806f1f44b090c175ffde2a7e5ab36c03"

export const SN118_NETUID = 118

/** The public Opentensor endpoints the app agrees to talk to. */
const TRUSTED_RPC_HOSTS = new Set([
  "entrypoint-finney.opentensor.ai",
  "archive.chain.opentensor.ai",
  "lite.chain.opentensor.ai",
])

/** Something about the chain the app refuses or could not read. */
export class ChainGammaError extends Error {
  readonly code: string
  constructor(
    code:
      | "chain_gamma_rpc_untrusted"
      | "chain_gamma_wrong_chain"
      | "chain_gamma_quote_failed"
      | "chain_gamma_insufficient_balance"
      | "chain_gamma_tx_failed"
      | "chain_gamma_tx_dropped"
      | "chain_gamma_no_deposit"
      | "chain_gamma_spend_too_small"
      | "chain_gamma_key_missing"
      | "chain_gamma_nothing_pending"
      | "chain_gamma_deposit_unreadable"
      | "chain_gamma_wallet_timeout"
      | "chain_gamma_tx_pending"
      | "chain_gamma_stake_origin_invalid"
      | "chain_gamma_stake_too_low"
      | "chain_gamma_unavailable",
    readonly detail?: string
  ) {
    super(detail ? `${code}: ${detail}` : code)
    this.name = "ChainGammaError"
    this.code = code
  }
}

/**
 * The RPC URL to dial: only wss on port 443 at a public Opentensor host.
 * Anything else, including one the backend sent, is refused.
 */
export function trustedRpcUrl(raw: string): string {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new ChainGammaError("chain_gamma_rpc_untrusted")
  }
  const port = url.port === "" ? "443" : url.port
  if (
    url.protocol !== "wss:" ||
    port !== "443" ||
    !TRUSTED_RPC_HOSTS.has(url.hostname) ||
    url.username ||
    url.password
  ) {
    throw new ChainGammaError("chain_gamma_rpc_untrusted")
  }
  return `wss://${url.hostname}:443${url.pathname === "/" ? "" : url.pathname}`
}

export function assertGenesis(actual: string, expected: string): void {
  if (
    actual.toLowerCase() !== expected.toLowerCase() ||
    expected.toLowerCase() !== FINNEY_GENESIS
  ) {
    throw new ChainGammaError("chain_gamma_wrong_chain")
  }
}

/** A u64 from codec JSON: number, decimal string, or 0x hex string. */
export function toBigInt(value: unknown): bigint | null {
  if (typeof value === "bigint") return value >= 0n ? value : null
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value >= 0 ? BigInt(value) : null
  }
  if (typeof value === "string") {
    const text = value.trim()
    if (/^0x[0-9a-f]+$/i.test(text)) return BigInt(text)
    if (/^\d+$/.test(text)) return BigInt(text)
  }
  return null
}

function pick(record: unknown, ...names: string[]): unknown {
  if (!record || typeof record !== "object") return undefined
  for (const name of names) {
    if (name in record) return (record as Record<string, unknown>)[name]
  }
  return undefined
}

/**
 * The gamma a `sim_mint_gamma` quote mints, from the runtime call's
 * Result<(alpha, tao_value, gamma), DispatchError> as codec JSON
 * (`{ ok: [a, t, g] }`). Throws on Err or an unreadable answer.
 */
export function quoteGammaFromJSON(json: unknown): bigint {
  const ok = pick(json, "ok", "Ok")
  if (Array.isArray(ok) && ok.length === 3) {
    const gamma = toBigInt(ok[2])
    if (gamma !== null) return gamma
  }
  const err = pick(json, "err", "Err")
  throw new ChainGammaError(
    "chain_gamma_quote_failed",
    err === undefined ? "unreadable quote" : JSON.stringify(err)
  )
}

export type DepositOnChain = { balance: bigint; spendable: bigint }

/**
 * `get_gamma_deposit` (Option<{ deposit: { balance, … }, spendable }>) as
 * codec JSON, or null when there is no deposit.
 */
export function depositFromJSON(json: unknown): DepositOnChain | null {
  if (json === null || json === undefined) return null
  const deposit = pick(json, "deposit")
  const balance = toBigInt(pick(deposit, "balance"))
  const spendable = toBigInt(pick(json, "spendable"))
  if (balance === null || spendable === null) return null
  return { balance, spendable: spendable > balance ? balance : spendable }
}

/** One SN118 stake position of a coldkey: alpha staked on a validator. */
export type StakePosition = {
  /** The validator hotkey the stake is on: mint_gamma_with_stake's origin. */
  hotkey: string
  /** Alpha staked, 1e9 units per alpha. */
  alphaUnits: bigint
}

/**
 * The coldkey's positions on `netuid` from
 * `StakeInfoRuntimeApi.get_stake_info_for_coldkey` as codec JSON (an array of
 * `{ hotkey, coldkey, netuid, stake, ... }`), largest first. Leaves out empty
 * positions and any hotkey in `excludeHotkeys` (payment keys: a deposit
 * hotkey is never a stake origin).
 */
export function stakePositionsFromJSON(
  json: unknown,
  netuid: number,
  excludeHotkeys: readonly string[] = []
): StakePosition[] {
  if (!Array.isArray(json)) return []
  const byHotkey = new Map<string, bigint>()
  for (const entry of json) {
    const hotkey = pick(entry, "hotkey")
    const entryNetuid = toBigInt(pick(entry, "netuid"))
    const stake = toBigInt(pick(entry, "stake"))
    if (typeof hotkey !== "string" || !hotkey) continue
    if (entryNetuid !== BigInt(netuid) || stake === null || stake <= 0n)
      continue
    if (excludeHotkeys.some((excluded) => sameWalletKey(excluded, hotkey)))
      continue
    byHotkey.set(hotkey, (byHotkey.get(hotkey) ?? 0n) + stake)
  }
  return [...byHotkey]
    .map(([hotkey, alphaUnits]) => ({ hotkey, alphaUnits }))
    .sort((a, b) =>
      a.alphaUnits === b.alphaUnits ? 0 : a.alphaUnits > b.alphaUnits ? -1 : 1
    )
}

/** `SubtensorModule.mint_gamma` (call 166) arguments, in dispatch order. */
export function mintGammaArgs(input: {
  hotkey: string
  netuid: number
  amountRao: bigint
  minAmountOut: bigint
}): [string, number, bigint, bigint, null] {
  return [input.hotkey, input.netuid, input.amountRao, input.minAmountOut, null]
}

/**
 * `SubtensorModule.mint_gamma_with_stake` (call 167) arguments, in dispatch
 * order at subtensor v497: origin_hotkey, destination_hotkey, netuid,
 * alpha_amount, min_amount_out, daily_spend_cap (None). Refuses an origin
 * that is the destination payment key.
 */
export function mintGammaWithStakeArgs(input: {
  originHotkey: string
  destinationHotkey: string
  netuid: number
  amountAlpha: bigint
  minAmountOut: bigint
}): [string, string, number, bigint, bigint, null] {
  if (
    !input.originHotkey ||
    sameWalletKey(input.originHotkey, input.destinationHotkey)
  ) {
    throw new ChainGammaError("chain_gamma_stake_origin_invalid")
  }
  return [
    input.originHotkey,
    input.destinationHotkey,
    input.netuid,
    input.amountAlpha,
    input.minAmountOut,
    null,
  ]
}
