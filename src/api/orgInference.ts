import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

// Org inference (backend#2443): personal-key sharing, org credits, allowances
// and org usage. Every field the backend may not return yet is optional so the
// UI can feature-detect against older backends.

const enc = encodeURIComponent

export const KeyShareSchema = z.object({
  companyId: z.string(),
  companyName: z.string().default(""),
  companySlug: z.string().default(""),
})
export type KeyShare = z.infer<typeof KeyShareSchema>
export const KeySharesResponseSchema = z.object({
  shares: z.array(KeyShareSchema).default([]),
})

export function listUserKeyShares(
  provider: string
): Promise<Result<z.infer<typeof KeySharesResponseSchema>>> {
  return fetchDittoAPI(
    `/api/v5/keys/${enc(provider)}/shares`,
    KeySharesResponseSchema
  )
}

export function shareUserKey(provider: string, companyId: string) {
  return fetchDittoAPI(`/api/v5/keys/${enc(provider)}/share`, z.unknown(), {
    method: "POST",
    body: { companyId },
  })
}

export function unshareUserKey(provider: string, companyId: string) {
  return fetchDittoAPI(
    `/api/v5/keys/${enc(provider)}/share/${enc(companyId)}`,
    z.unknown(),
    { method: "DELETE" }
  )
}

export const CompanyAllowanceSchema = z.object({
  memberUid: z.string().default(""),
  period: z.string().default("monthly"),
  limitTokens: z.number().int().nullable().default(null),
  usedTokens: z.number().int().default(0),
  enabled: z.boolean().default(true),
})
export type CompanyAllowance = z.infer<typeof CompanyAllowanceSchema>

export const CompanyPurchaseSchema = z.object({
  id: z.union([z.number(), z.string()]).optional(),
  tokens: z.number().int().default(0),
  cents: z.number().int().default(0),
  createdAt: z.string().default(""),
  createdByUid: z.string().default(""),
})

export const CompanyCreditsSchema = z.object({
  balanceTokens: z.number().int().default(0),
  // The backend converts token balances to float64 millicents; the result can
  // have a fractional part even though the underlying token count is integral.
  balanceMillicents: z.number().default(0),
  allowances: z.array(CompanyAllowanceSchema).default([]),
  purchases: z.array(CompanyPurchaseSchema).default([]),
  canManage: z.boolean().default(false),
})
export type CompanyCredits = z.infer<typeof CompanyCreditsSchema>

export const CompanyUsageRowSchema = z.object({
  bucket: z.string().default(""),
  calls: z.number().int().default(0),
  dittoTokens: z.number().int().default(0),
  listPriceTokens: z.number().int().default(0),
  byokListPriceTokens: z.number().int().default(0),
  promptTokens: z.number().int().default(0),
  completionTokens: z.number().int().default(0),
})
export type CompanyUsageRow = z.infer<typeof CompanyUsageRowSchema>
export const CompanyUsageSchema = z.object({
  rows: z.array(CompanyUsageRowSchema).default([]),
})

export type CompanyUsageGroupBy = "member" | "endpoint" | "provider" | "leg"

export function companyCreditsURL(companyId: string): string {
  return `/api/v5/companies/${enc(companyId)}/credits`
}

export function companyUsageURL(
  companyId: string,
  groupBy: CompanyUsageGroupBy
): string {
  return `/api/v5/companies/${enc(companyId)}/usage?groupBy=${groupBy}`
}

export const CompanyTransferResultSchema = z.object({
  balanceTokens: z.number().int().default(0),
  transferredTokens: z.number().int().default(0),
  paymentId: z.string().default(""),
})

export function transferCompanyCredits(companyId: string, tokens: number) {
  return fetchDittoAPI(
    `/api/v5/companies/${enc(companyId)}/credits/transfer`,
    CompanyTransferResultSchema,
    { method: "POST", body: { tokens } }
  )
}

/** Human label for a usage bucket when grouped by billing leg. */
export function usageLegLabel(bucket: string): "ditto" | "byok" | "other" {
  const b = bucket.toLowerCase()
  if (b === "byok") return "byok"
  if (b === "ditto" || b === "covered") return "ditto"
  return "other"
}
