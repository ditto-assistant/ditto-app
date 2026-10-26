import { z } from "zod"
import { HttpsUrlSchema } from "@/api/httpsUrl"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { checkoutReturnUrl } from "./resourceSubscriptions"

export const PaygSchema = z.object({
  purchaseType: z.literal("deposit"),
  depositAmountCents: z.number().int().positive(),
  activated: z.boolean(),
  creditUnits: z.number().nonnegative(),
  available: z.boolean(),
})

export function getPayg() {
  return fetchDittoAPIOrThrow(
    (uid) => `/api/v5/users/${encodeURIComponent(uid)}/billing/payg`,
    PaygSchema
  )
}

export const PaygQuoteSchema = z.object({
  minimumAutoTopupBudgetCents: z.number().int().positive().optional(),
  taxCalculatedAtCheckout: z.boolean().optional(),
  quoteId: z.string().min(1),
  currency: z.literal("usd"),
  depositAmountCents: z.number().int().positive(),
  grossCents: z.number().int().positive(),
  feeReserveCents: z.number().int().nonnegative(),
  creditUnits: z.number().nonnegative(),
  expiresAt: z.string().datetime({ offset: true }),
})
export type PaygQuote = z.infer<typeof PaygQuoteSchema>

export function previewPaygDeposit() {
  return fetchDittoAPIOrThrow(
    (uid) => `/api/v5/users/${encodeURIComponent(uid)}/billing/payg/preview`,
    PaygQuoteSchema,
    { method: "POST", body: {} }
  )
}

export type PaygAutoTopupTerms = {
  consent: true
  amountCents: number
  thresholdCents: number
  monthlyBudgetCents: number
}

export function startPaygCheckout(
  quoteId: string,
  autoTopup?: PaygAutoTopupTerms
) {
  return fetchDittoAPIOrThrow(
    (uid) => `/api/v5/users/${encodeURIComponent(uid)}/billing/payg/checkout`,
    z.object({ url: HttpsUrlSchema }),
    {
      method: "POST",
      body: {
        returnUrl: checkoutReturnUrl(),
        quoteId,
        ...(autoTopup ? { autoTopup } : {}),
      },
    }
  )
}
