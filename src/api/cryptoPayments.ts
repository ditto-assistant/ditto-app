import type { User } from "firebase/auth"
import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

const integer = z.number().int().safe().nonnegative()

export const CryptoAssetQuoteSchema = z.object({
  asset: z.enum(["tao", "alpha"]),
  netuid: integer.nullable(),
  symbol: z.string(),
  unitUsd: z.number().finite().positive(),
})

export const CryptoDepositSchema = z.object({
  id: z.string(),
  asset: z.enum(["tao", "alpha"]),
  netuid: integer.nullable(),
  amount: z.string(),
  usdCents: integer,
  credits: integer,
  status: z.string(),
  txHash: z.string(),
  createdAt: z.string(),
  buy: z.object({
    id: z.string(),
    status: z.string(),
    targetNetuid: integer,
    validatorHotkey: z.string().nullable(),
    treasuryAddress: z.string().nullable(),
    steps: z
      .array(
        z.object({
          stage: z.string(),
          status: z.string(),
          receiptId: z.string(),
        })
      )
      .optional(),
  }),
})

export const CryptoDepositStatusSchema = z.object({
  enabled: z.boolean(),
  mode: z.enum(["disabled", "preview-fixture", "live"]),
  address: z.string().nullable(),
  balanceCredits: integer.optional(),
  quote: z
    .object({
      taoUsd: z.number().finite().positive(),
      creditsPerUsd: z.number().int().safe().positive(),
      assets: z.array(CryptoAssetQuoteSchema),
      asOf: z.string(),
      synthetic: z.boolean().optional(),
    })
    .nullable(),
  deposits: z.array(CryptoDepositSchema),
})

export type CryptoDepositStatus = z.infer<typeof CryptoDepositStatusSchema>
export type PreviewCryptoDeposit = {
  asset: "tao" | "alpha"
  netuid?: number
  amount: string
  idempotencyKey: string
}

export function getCryptoDeposit(
  user: User,
  netuid?: number,
  signal?: AbortSignal
) {
  const search = netuid === undefined ? "" : `?netuid=${netuid}`
  return fetchDittoAPIOrThrow(
    `/api/v5/crypto/deposit${search}`,
    CryptoDepositStatusSchema,
    { user, signal }
  )
}

/** The server independently enforces the preview runtime and QA-account gate. */
export function simulateCryptoDeposit(
  user: User,
  request: PreviewCryptoDeposit
) {
  return fetchDittoAPIOrThrow(
    "/api/v5/crypto/preview-deposits",
    CryptoDepositStatusSchema,
    { method: "POST", body: request, user }
  )
}

export function cryptoNetuid(value: string): number | null {
  if (!/^[1-9]\d{0,4}$/.test(value)) return null
  const netuid = Number(value)
  return netuid <= 65535 ? netuid : null
}

export function validCryptoAmount(value: string): boolean {
  return /^\d{1,9}(?:\.\d{1,9})?$/.test(value) && Number(value) > 0
}

export function formatCryptoCredit(cents: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(cents / 100)
}

export function formatCryptoQuote(unitUsd: number): string {
  if (unitUsd < 0.000000001) return "<$0.000000001"
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 9,
  }).format(unitUsd)
}
