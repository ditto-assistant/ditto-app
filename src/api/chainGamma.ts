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
  uncreditedGamma: GammaString,
  uncreditedUnits: UnitsString,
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

/** Unlinks a payment key. Credits it already earned stay on the account. */
export async function unlinkChainGammaKey(keyID: string): Promise<void> {
  await fetchDittoAPIOrThrow(
    () => `${BASE}/keys/${encodeURIComponent(keyID)}`,
    z.unknown(),
    { method: "DELETE" }
  )
}
