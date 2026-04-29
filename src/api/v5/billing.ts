import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

// ---------------------------------------------------------------------------
// Schemas (mirror backend response shapes from pkg/api/v5/billing/*)
// ---------------------------------------------------------------------------

export const CheckoutSessionResponseSchema = z.object({
  provider: z.enum(["dodo", "stripe", "none"]),
  checkoutUrl: z.string().url(),
  sessionId: z.string(),
})

export const AutoTopupConfigResponseSchema = z.object({
  enabled: z.boolean(),
  amountCents: z.number(),
  thresholdCents: z.number(),
  monthlyBudgetCents: z.number(),
  monthlySpentCents: z.number(),
})

export type CheckoutSession = z.infer<typeof CheckoutSessionResponseSchema>
export type AutoTopupConfig = z.infer<typeof AutoTopupConfigResponseSchema>
export type AutoTopupConfigUpdate = {
  enabled?: boolean
  amountCents?: number
  thresholdCents?: number
  monthlyBudgetCents?: number
}
export type CheckoutSessionSource = "manual" | "migration" | "auto_topup_setup"

// ---------------------------------------------------------------------------
// Validation ranges (mirror backend; keep in sync with autotopup_config.go)
// ---------------------------------------------------------------------------

export const TOPUP_AMOUNT_MIN_CENTS = 500 // $5
export const TOPUP_AMOUNT_MAX_CENTS = 50000 // $500

export const AUTOTOPUP_AMOUNT_MIN_CENTS = 500 // $5
export const AUTOTOPUP_AMOUNT_MAX_CENTS = 10000 // $100
export const AUTOTOPUP_THRESHOLD_MIN_CENTS = 50 // $0.50
export const AUTOTOPUP_THRESHOLD_MAX_CENTS = 2000 // $20
export const AUTOTOPUP_BUDGET_MIN_CENTS = 500 // $5
export const AUTOTOPUP_BUDGET_MAX_CENTS = 50000 // $500

// ---------------------------------------------------------------------------
// API functions — wrap fetchDittoAPIOrThrow so callers get plain Promises
// (matches the pattern in @/api/userPreferences.ts).
// ---------------------------------------------------------------------------

/**
 * Create a provider-neutral hosted checkout session for a one-off top-up.
 * New pay-as-you-go billing uses Dodo; callers redirect to `checkoutUrl`.
 */
export function createCheckoutSession(
  amountCents: number,
  source: CheckoutSessionSource = "manual"
) {
  return fetchDittoAPIOrThrow(
    (userId) => `/api/v5/users/${userId}/billing/checkout-session`,
    CheckoutSessionResponseSchema,
    {
      method: "POST",
      body: { amountCents, source },
    }
  )
}

/**
 * Partial update of the user's auto-topup configuration. Returns the
 * post-update config plus the current monthlySpentCents.
 *
 * Server-enforced ranges (mirrored as constants above):
 *  - amountCents: 500–10000
 *  - thresholdCents: 50–2000
 *  - monthlyBudgetCents: 500–50000
 */
export function updateAutoTopupConfig(partial: AutoTopupConfigUpdate) {
  return fetchDittoAPIOrThrow(
    (userId) => `/api/v5/users/${userId}/billing/autotopup`,
    AutoTopupConfigResponseSchema,
    {
      method: "PATCH",
      body: partial,
    }
  )
}
