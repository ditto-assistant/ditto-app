import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

/**
 * Crypto top-ups: pay for credits with $TAO or $DITTO (Bittensor subnet 118
 * alpha) by sending to a personal deposit address. Backend:
 * pkg/services/cryptopay. Amounts are in rao (1e-9 of a whole token).
 */

export const RAO_PER_UNIT = 1_000_000_000

export const CryptoAssetSchema = z.enum(["tao", "ditto"])
export type CryptoAsset = z.infer<typeof CryptoAssetSchema>

export const CryptoQuoteSchema = z.object({
  taoUsd: z.number(),
  dittoTao: z.number(),
  dittoUsd: z.number(),
  blockNumber: z.number(),
  blockHash: z.string(),
  asOf: z.string(),
})
export type CryptoQuote = z.infer<typeof CryptoQuoteSchema>

export const CryptoDepositSchema = z.object({
  id: z.number(),
  asset: CryptoAssetSchema,
  amountRao: z.number(),
  amount: z.string(),
  unitUsd: z.number(),
  usdCents: z.number(),
  credits: z.number(),
  blockNumber: z.number(),
  status: z.string(),
  createdAt: z.string(),
  /** Inbound extrinsic hashes found for this deposit (may be empty). */
  txHashes: z.array(z.string()).optional(),
  /** complete | partial | error | "" — how complete the extrinsic search was. */
  txScan: z.string().optional(),
  taoUsd: z.number().optional(),
  dittoTao: z.number().optional(),
  taoUsdSource: z.string().optional(),
})
export type CryptoDeposit = z.infer<typeof CryptoDepositSchema>

export const CryptoDepositStatusSchema = z.object({
  enabled: z.boolean(),
  netuid: z.number(),
  address: z.string(),
  derivationPath: z.string().optional(),
  stakeHotkey: z.string().optional(),
  creditsPerUsd: z.number(),
  bonusBps: z.number(),
  quote: CryptoQuoteSchema.nullish(),
  lastSyncedAt: z.string().optional(),
  lastSyncedBlock: z.number().optional(),
  syncError: z.string().optional(),
  deposits: z.array(CryptoDepositSchema),
})
export type CryptoDepositStatus = z.infer<typeof CryptoDepositStatusSchema>

export const CRYPTO_DEPOSIT_URL = "/api/v5/crypto/deposit?sync=1"

/** Provision (idempotently) the caller's deposit address; returns the status. */
export async function createCryptoDepositAddress() {
  return await fetchDittoAPIOrThrow(
    "/api/v5/crypto/deposit-address",
    CryptoDepositStatusSchema,
    { method: "POST" }
  )
}

/** Credits granted for one whole unit of an asset at the quoted USD price. */
export function creditsPerUnit(
  unitUsd: number,
  creditsPerUsd: number,
  bonusBps = 0
): number {
  if (!(unitUsd > 0) || !(creditsPerUsd > 0)) return 0
  const cents = Math.floor(unitUsd * 100)
  const base = cents * (creditsPerUsd / 100)
  // base is a multiple of 1e7, so divide first: exact and never past 2^53.
  return Math.floor(base + (base / 10_000) * Math.max(bonusBps, 0))
}

/** USD price of an asset unit from a quote. */
export function unitUsdFor(quote: CryptoQuote, asset: CryptoAsset): number {
  return asset === "tao" ? quote.taoUsd : quote.dittoUsd
}

export const CRYPTO_ASSET_LABEL: Record<CryptoAsset, string> = {
  tao: "TAO",
  ditto: "DITTO",
}

/** Render a rao amount as a whole-unit decimal without trailing zeros. */
export function formatCryptoAmount(rao: number, maxDecimals = 6): string {
  const units = rao / RAO_PER_UNIT
  if (units === 0) return "0"
  if (Math.abs(units) < 1 / 10 ** maxDecimals) return units.toExponential(2)
  // Truncate rather than round: never show more than was received.
  const scale = 10 ** maxDecimals
  return (Math.floor(units * scale) / scale)
    .toFixed(maxDecimals)
    .replace(/\.?0+$/, "")
}

/** Format a USD price sensibly for both $300 TAO and $0.03 DITTO. */
export function formatUsdPrice(usd: number): string {
  if (!(usd > 0)) return "$0.00"
  const decimals = usd >= 1 ? 2 : usd >= 0.01 ? 4 : 6
  return `$${usd.toFixed(decimals)}`
}
