import { z } from "zod"
import { fetchDittoAPI, fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { getErrorStatus } from "@/types/errors"

/**
 * Pay with TAO (DITTO-2803, backend pkg/api/v5 chain gamma). Every endpoint
 * answers 404 while `chain_gamma_credits` is off for the caller, which the
 * app reads as "the card is hidden".
 *
 * Gamma amounts come twice: an exact decimal string for display and a
 * `…Units` integer string (1e9 per gamma) for arithmetic and transactions.
 */
const BASE = "/api/v5/chain-gamma"

const UnitsString = z.string().regex(/^\d+$/)
const GammaString = z.string()

const ChainGammaDepositSchema = z.object({
  coldkey: z.string(),
  balanceGamma: GammaString,
  balanceUnits: UnitsString,
  spendableGamma: GammaString,
  spendableUnits: UnitsString,
})

const ChainGammaKeySchema = z.object({
  id: z.string().min(1),
  address: z.string().min(1),
  cryptoType: z.enum(["ed25519", "sr25519"]),
  createdAt: z.string(),
  creditedGamma: GammaString,
  creditedUnits: UnitsString,
  // Null when the chain could not be read (status.chainAvailable false);
  // credited amounts come from the ledger and are always present.
  uncreditedGamma: GammaString.nullable(),
  uncreditedUnits: UnitsString.nullable(),
  deposit: ChainGammaDepositSchema.nullable(),
})
export type ChainGammaKey = z.infer<typeof ChainGammaKeySchema>

export const ChainGammaStatusSchema = z.object({
  netuid: z.number().int(),
  genesisHash: z.string(),
  rpcUrl: z.string(),
  serviceHotkey: z.string().nullable(),
  chainAvailable: z.boolean(),
  servicePublished: z.boolean().nullable(),
  gammaEnabled: z.boolean().nullable(),
  tokensPerDollar: z.number(),
  creditedGamma: GammaString,
  creditedUnits: UnitsString,
  lastScanBlock: z.number().int().nullable(),
  keys: z.array(ChainGammaKeySchema),
})
export type ChainGammaStatus = z.infer<typeof ChainGammaStatusSchema>

/**
 * The caller's payment keys and credits, or null when the feature is off
 * for them (404). Other failures throw, so the card can tell "hidden" from
 * "couldn't load".
 */
export async function fetchChainGammaStatus(): Promise<ChainGammaStatus | null> {
  const result = await fetchDittoAPI(
    () => `${BASE}/status`,
    ChainGammaStatusSchema
  )
  if (result.ok) return result.ok
  if (getErrorStatus(result.err) === 404) return null
  throw result.err
}

/**
 * Credits the caller's payment keys at the finalized head and answers the
 * new status. 429 when asked too often; null when the feature is off.
 */
export async function refreshChainGamma(): Promise<ChainGammaStatus | null> {
  const result = await fetchDittoAPI(
    () => `${BASE}/refresh`,
    ChainGammaStatusSchema,
    { method: "POST" }
  )
  if (result.ok) return result.ok
  if (getErrorStatus(result.err) === 404) return null
  throw result.err
}

const ChainGammaQuoteSchema = z.object({
  /** Set for a TAO quote; omitted for a stake quote. */
  amountRao: UnitsString.optional(),
  /** Set for a stake (alpha) quote; omitted for a TAO quote. */
  amountAlpha: UnitsString.optional(),
  gammaUnits: UnitsString,
  gamma: GammaString,
  /** 95% of gammaUnits: the mint's min_amount_out, passed as is. */
  minGammaUnits: UnitsString,
  alphaBurned: UnitsString,
  taoValueRao: UnitsString,
  block: z.number().int(),
  toleranceBps: z.number().int(),
})

export type ChainGammaQuote = { gammaUnits: bigint; minGammaUnits: bigint }

async function fetchQuote(
  param: "amountRao" | "amountAlpha",
  amount: bigint
): Promise<ChainGammaQuote> {
  const body = await fetchDittoAPIOrThrow(
    () => `${BASE}/quote?${param}=${amount.toString()}`,
    ChainGammaQuoteSchema
  )
  // The answer must be for this amount, of this kind.
  if (body[param] !== amount.toString()) {
    throw Object.assign(new Error("quote for another amount"), {
      code: "chain_gamma_quote_failed",
    })
  }
  return {
    gammaUnits: BigInt(body.gammaUnits),
    minGammaUnits: BigInt(body.minGammaUnits),
  }
}

/**
 * What a mint of `amountRao` would credit now, quoted by the backend at the
 * finalized head (`GammaRuntimeApi.sim_mint_gamma`). Throws the backend's
 * error: 409 `chain_gamma_mint_unavailable` when the chain refuses the mint,
 * 503 `chain_gamma_chain_unavailable` when the backend cannot reach it.
 */
export function fetchChainGammaQuote(
  amountRao: bigint
): Promise<ChainGammaQuote> {
  return fetchQuote("amountRao", amountRao)
}

/**
 * What burning `amountAlpha` (1e9 units per alpha) of SN118 stake would
 * credit now (`mint_gamma_with_stake`). The backend reads no stake: the app
 * checks the position itself before asking.
 */
export function fetchChainGammaStakeQuote(
  amountAlpha: bigint
): Promise<ChainGammaQuote> {
  return fetchQuote("amountAlpha", amountAlpha)
}

/**
 * A request that never reached the backend (offline, DNS, CORS, a dropped
 * connection): fetch rejects with a TypeError and there is no HTTP status.
 * Only this lets the card fall back to quoting from the chain itself.
 */
export function isNetworkFailure(error: unknown): boolean {
  return error instanceof TypeError && getErrorStatus(error) === undefined
}

/** Unlinks a payment key. Credits it already earned stay on the account. */
export async function unlinkChainGammaKey(keyID: string): Promise<void> {
  await fetchDittoAPIOrThrow(
    () => `${BASE}/keys/${encodeURIComponent(keyID)}`,
    z.unknown(),
    { method: "DELETE" }
  )
}
