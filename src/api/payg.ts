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
  // Absent on servers that only support fee-free $25 refills.
  minimumAutoTopupAmountCents: z.number().int().positive().optional(),
  autoTopupProcessingFeeCents: z.number().int().positive().optional(),
  minimumAutoTopupBudgetWithFeeCents: z.number().int().positive().optional(),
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
  /** Send only when the payer was shown the fee charged on each refill. */
  acceptProcessingFee?: true
}

export type PaygRefill = {
  amountCents: number
  /** Charged on top of each refill. It adds no credits. */
  feeCents: number
  thresholdCents: number
  /** Smallest monthly cap that covers one taxed refill. */
  minimumBudgetCents: number
}

/**
 * The automatic refill a starter pack offers. Consent copy and the checkout
 * request both read this, so what is shown is what is authorized.
 */
export function paygRefill(quote: PaygQuote | undefined): PaygRefill {
  if (
    quote?.minimumAutoTopupAmountCents &&
    quote.autoTopupProcessingFeeCents &&
    quote.minimumAutoTopupBudgetWithFeeCents
  )
    return {
      amountCents: quote.minimumAutoTopupAmountCents,
      feeCents: quote.autoTopupProcessingFeeCents,
      thresholdCents: 200,
      minimumBudgetCents: quote.minimumAutoTopupBudgetWithFeeCents,
    }
  return {
    amountCents: 2500,
    feeCents: 0,
    thresholdCents: 200,
    minimumBudgetCents: quote?.minimumAutoTopupBudgetCents ?? 3250,
  }
}

export function paygRefillConsent(
  refill: PaygRefill,
  monthlyBudgetCents: number
): PaygAutoTopupTerms {
  return {
    consent: true,
    amountCents: refill.amountCents,
    thresholdCents: refill.thresholdCents,
    monthlyBudgetCents,
    ...(refill.feeCents > 0 ? { acceptProcessingFee: true as const } : {}),
  }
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
