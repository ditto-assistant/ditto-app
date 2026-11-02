import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

export const CreditPackSchema = z.object({
  id: z.string(),
  revenueCatProductId: z.string(),
  tokens: z.number(),
  label: z.string(),
  description: z.string().optional(),
  sortOrder: z.number().optional().default(0),
})

export const CreditPacksResponseSchema = z.object({
  packs: z.array(CreditPackSchema),
})

export const RevenueCatCreditPurchaseRefreshResponseSchema = z
  .object({
    balance: z.number().optional(),
    testBalance: z.number().optional(),
    creditedTokens: z.number().optional(),
    transactionIdentifier: z.string().optional(),
    alreadyProcessed: z.boolean().optional().default(false),
  })
  .passthrough()

export type CreditPack = z.infer<typeof CreditPackSchema>
export type RevenueCatCreditPurchaseRefreshResponse = z.infer<
  typeof RevenueCatCreditPurchaseRefreshResponseSchema
>

export interface RefreshRevenueCatCreditPurchaseParams {
  productIdentifier: string
  transactionIdentifier: string
  purchaseDate?: string
  purchaseToken?: string | null
}

export function getCreditPacks() {
  return fetchDittoAPIOrThrow(
    "/api/v2/billing/credit-packs",
    CreditPacksResponseSchema
  )
}

export function refreshRevenueCatCreditPurchase(
  params: RefreshRevenueCatCreditPurchaseParams
) {
  return fetchDittoAPIOrThrow(
    (userId) =>
      `/api/v2/users/${userId}/billing/revenuecat/credit-purchase/refresh`,
    RevenueCatCreditPurchaseRefreshResponseSchema,
    {
      method: "POST",
      body: params,
    }
  )
}
