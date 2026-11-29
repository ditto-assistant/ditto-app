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
      | "chain_gamma_tx_failed"
      | "chain_gamma_tx_dropped"
      | "chain_gamma_no_deposit"
      | "chain_gamma_spend_too_small"
      | "chain_gamma_key_missing"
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

/**
 * The raw SCALE answer of `GammaRuntimeApi_sim_mint_gamma` via state_call:
 * a Result whose Ok holds three little-endian u64s.
 */
export function quoteGammaFromScale(bytes: Uint8Array): bigint {
  if (bytes.length < 25 || bytes[0] !== 0) {
    throw new ChainGammaError("chain_gamma_quote_failed", "quote refused")
  }
  let gamma = 0n
  for (let i = 7; i >= 0; i--) gamma = (gamma << 8n) | BigInt(bytes[17 + i]!)
  return gamma
}

/** SCALE for (u16 netuid, u64 amount): the sim_mint_gamma arguments. */
export function encodeQuoteArgs(netuid: number, amountRao: bigint): Uint8Array {
  const out = new Uint8Array(10)
  out[0] = netuid & 0xff
  out[1] = (netuid >> 8) & 0xff
  let value = amountRao
  for (let i = 0; i < 8; i++) {
    out[2 + i] = Number(value & 0xffn)
    value >>= 8n
  }
  return out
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
