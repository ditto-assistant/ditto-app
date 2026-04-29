import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

// ---------------------------------------------------------------------------
// Schemas (mirror backend response shapes from pkg/api/v5/billing/*)
// ---------------------------------------------------------------------------

export const CustomerSessionResponseSchema = z.object({
  clientSecret: z.string(),
})

export const SetupIntentResponseSchema = z.object({
  clientSecret: z.string(),
  setupIntentId: z.string(),
})

export const PaymentIntentResponseSchema = z.object({
  clientSecret: z.string(),
  paymentIntentId: z.string(),
  amountCents: z.number(),
})

export const CheckoutSessionResponseSchema = z.object({
  provider: z.enum(["dodo", "stripe", "none"]),
  checkoutUrl: z.string().url(),
  sessionId: z.string(),
})

export const PaymentMethodViewSchema = z.object({
  id: z.string(),
  brand: z.string(),
  last4: z.string(),
  expMonth: z.number(),
  expYear: z.number(),
  isDefault: z.boolean(),
})

export const PaymentMethodsListResponseSchema = z.object({
  paymentMethods: z.array(PaymentMethodViewSchema),
})

export const DeletePaymentMethodResponseSchema = z.object({
  id: z.string(),
  deleted: z.boolean(),
})

export const SetDefaultPaymentMethodResponseSchema = z.object({
  defaultPaymentMethodId: z.string(),
})

export const PortalSessionResponseSchema = z.object({
  url: z.string(),
})

export const AutoTopupConfigResponseSchema = z.object({
  enabled: z.boolean(),
  amountCents: z.number(),
  thresholdCents: z.number(),
  monthlyBudgetCents: z.number(),
  monthlySpentCents: z.number(),
})

export type PaymentMethodView = z.infer<typeof PaymentMethodViewSchema>
export type CheckoutSession = z.infer<typeof CheckoutSessionResponseSchema>
export type AutoTopupConfig = z.infer<typeof AutoTopupConfigResponseSchema>
export type AutoTopupConfigUpdate = {
  enabled?: boolean
  amountCents?: number
  thresholdCents?: number
  monthlyBudgetCents?: number
}
export type PaymentIntentSource = "manual" | "auto_topup"
export type CheckoutSessionSource = "manual" | "migration"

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
 * Create a Stripe Customer Session — used to power the saved-PM picker inside
 * the PaymentElement. Pair with the PaymentIntent's clientSecret in
 * `stripe.elements({ clientSecret, customerSessionClientSecret })`.
 */
export function createCustomerSession() {
  return fetchDittoAPIOrThrow(
    (userId) => `/api/v5/users/${userId}/billing/customer-session`,
    CustomerSessionResponseSchema,
    { method: "POST" }
  )
}

/**
 * Create a SetupIntent for off-session card capture. Used for the
 * "save a card without spending" flow (auto-topup setup, onboarding).
 */
export function createSetupIntent() {
  return fetchDittoAPIOrThrow(
    (userId) => `/api/v5/users/${userId}/billing/setup-intent`,
    SetupIntentResponseSchema,
    { method: "POST" }
  )
}

/**
 * Create a PaymentIntent for a one-off top-up. `amountCents` must be between
 * 100 and 50000 (server-enforced). `source` defaults to `"manual"` for
 * user-initiated top-ups.
 */
export function createPaymentIntent(
  amountCents: number,
  source: PaymentIntentSource = "manual"
) {
  return fetchDittoAPIOrThrow(
    (userId) => `/api/v5/users/${userId}/billing/payment-intent`,
    PaymentIntentResponseSchema,
    {
      method: "POST",
      body: { amountCents, source },
    }
  )
}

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

/** List every saved payment method for the authenticated user. */
export function listPaymentMethods() {
  return fetchDittoAPIOrThrow(
    (userId) => `/api/v5/users/${userId}/billing/payment-methods`,
    PaymentMethodsListResponseSchema
  )
}

/** Detach a saved payment method. */
export function deletePaymentMethod(paymentMethodId: string) {
  return fetchDittoAPIOrThrow(
    (userId) =>
      `/api/v5/users/${userId}/billing/payment-methods/${encodeURIComponent(
        paymentMethodId
      )}`,
    DeletePaymentMethodResponseSchema,
    { method: "DELETE" }
  )
}

/** Mark a saved payment method as the default. */
export function setDefaultPaymentMethod(paymentMethodId: string) {
  return fetchDittoAPIOrThrow(
    (userId) =>
      `/api/v5/users/${userId}/billing/payment-methods/${encodeURIComponent(
        paymentMethodId
      )}/default`,
    SetDefaultPaymentMethodResponseSchema,
    { method: "POST" }
  )
}

/**
 * Create a Stripe billing-portal session for legacy subscribers / users who
 * prefer the hosted Stripe UI. Returns the URL to redirect to.
 */
export function createPortalSession(returnUrl?: string) {
  return fetchDittoAPIOrThrow(
    (userId) => `/api/v5/users/${userId}/billing/portal-session`,
    PortalSessionResponseSchema,
    {
      method: "POST",
      body: returnUrl ? { returnUrl } : {},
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
