import { z } from "zod"
import { fetchWithDittoHeaders } from "@/lib/fetch"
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

export const GoDateSchema = z.preprocess((value) => {
  if (value instanceof Date) return value
  if (typeof value === "string" || typeof value === "number") {
    return new Date(value)
  }
  return value
}, z.date())

export const parseGoDate = (value: unknown): Date => GoDateSchema.parse(value)

export const BillingPaymentSchema = z.object({
  id: z.number(),
  paymentProvider: z.enum(["dodo", "stripe"]),
  providerPaymentId: z.string(),
  status: z.enum([
    "payment.processing",
    "payment.succeeded",
    "payment.failed",
    "payment.cancelled",
  ]),
  source: z.string().optional().default(""),
  productType: z.string().optional().default(""),
  amountCents: z.number(),
  chargedAmountCents: z.number(),
  chargedCurrency: z.string().optional().default(""),
  checkoutSessionId: z.string().optional().default(""),
  invoiceDownloadUrl: z.string().optional().default(""),
  errorCode: z.string().optional().default(""),
  errorMessage: z.string().optional().default(""),
  createdAt: GoDateSchema,
  updatedAt: GoDateSchema,
})

export const BillingHistoryResponseSchema = z.object({
  payments: z.array(BillingPaymentSchema),
})

export const BillingPortalSessionResponseSchema = z.object({
  url: z.string().url(),
})

export const ReceiptLineItemSchema = z.object({
  id: z.number(),
  serviceName: z.string().optional().default(""),
  provider: z.string().optional().default(""),
  serviceType: z.string().optional().default(""),
  timestamp: z.string().optional().default(""),
  inputTokens: z.number().nullable().optional(),
  outputTokens: z.number().nullable().optional(),
  inputMediaTokens: z.number().nullable().optional(),
  outputAudioTokens: z.number().nullable().optional(),
  cachedInputTokens: z.number().nullable().optional(),
  cachedInputMediaTokens: z.number().nullable().optional(),
  totalTokens: z.number().nullable().optional(),
  callDurationSeconds: z.number().nullable().optional(),
  dataProcessedBytes: z.number().nullable().optional(),
  dataStoredBytes: z.number().nullable().optional(),
  dittoTokenCost: z.number().nullable().optional(),
  numImages: z.number().nullable().optional(),
  numSearches: z.number().nullable().optional(),
  numApiCalls: z.number().nullable().optional(),
  metadata: z.record(z.string(), z.unknown()).optional().default({}),
})

export const ReceiptGroupItemSchema = z.object({
  id: z.string(),
  groupId: z.string().optional().default(""),
  memoryPairId: z.string().optional().default(""),
  occurredAt: z.string().optional().default(""),
  receiptCount: z.number(),
  totalDittoTokenCost: z.number(),
  receipts: z.array(ReceiptLineItemSchema),
})

export const ReceiptGroupsResponseSchema = z.object({
  items: z.array(ReceiptGroupItemSchema),
  page: z.number(),
  nextPage: z.number(),
  prevPage: z.number().optional().default(0),
  pageSize: z.number(),
})

export type CheckoutSession = z.infer<typeof CheckoutSessionResponseSchema>
export type AutoTopupConfig = z.infer<typeof AutoTopupConfigResponseSchema>
export type BillingPayment = z.infer<typeof BillingPaymentSchema>
export type BillingHistory = z.infer<typeof BillingHistoryResponseSchema>
export type BillingPortalSession = z.infer<
  typeof BillingPortalSessionResponseSchema
>
export type ReceiptLineItem = z.infer<typeof ReceiptLineItemSchema>
export type ReceiptGroupItem = z.infer<typeof ReceiptGroupItemSchema>
export type ReceiptGroupsResponse = z.infer<typeof ReceiptGroupsResponseSchema>
export type AutoTopupConfigUpdate = {
  enabled?: boolean
  amountCents?: number
  thresholdCents?: number
  monthlyBudgetCents?: number
}
export type CheckoutSessionSource = "manual" | "migration" | "auto_topup_setup"
export interface CheckoutSessionRedirects {
  returnUrl: string
  cancelUrl: string
}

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

const billingRedirectURL = (
  param:
    | "topupSuccess"
    | "topupCanceled"
    | "payAsYouGoSuccess"
    | "payAsYouGoCanceled"
    | "portalReturn"
) => {
  const url = new URL("/", window.location.origin)
  url.searchParams.set("openModal", "settings")
  url.searchParams.set("openTab", "account")
  url.searchParams.set(param, "true")
  return url.toString()
}

export const currentBillingRedirects = (
  source: CheckoutSessionSource = "manual"
): CheckoutSessionRedirects => {
  const isPayAsYouGoSetup = source === "auto_topup_setup"
  return {
    returnUrl: billingRedirectURL(
      isPayAsYouGoSetup ? "payAsYouGoSuccess" : "topupSuccess"
    ),
    cancelUrl: billingRedirectURL(
      isPayAsYouGoSetup ? "payAsYouGoCanceled" : "topupCanceled"
    ),
  }
}

export const currentBillingPortalReturnURL = () =>
  billingRedirectURL("portalReturn")

// ---------------------------------------------------------------------------
// API functions — wrap fetchDittoAPIOrThrow so callers get plain Promises
// (matches the pattern in @/api/userPreferences.ts).
// ---------------------------------------------------------------------------

/**
 * Create a provider-neutral hosted checkout session for a one-off top-up.
 * Callers redirect to `checkoutUrl`.
 */
export function createCheckoutSession(
  amountCents: number,
  source: CheckoutSessionSource = "manual",
  redirects: CheckoutSessionRedirects = currentBillingRedirects(source)
) {
  return fetchDittoAPIOrThrow(
    (userId) => `/api/v5/users/${userId}/billing/checkout-session`,
    CheckoutSessionResponseSchema,
    {
      method: "POST",
      body: { amountCents, source, ...redirects },
    }
  )
}

export function createBillingPortalSession(
  returnUrl = currentBillingPortalReturnURL()
) {
  return fetchDittoAPIOrThrow(
    (userId) => `/api/v5/users/${userId}/billing/portal-session`,
    BillingPortalSessionResponseSchema,
    {
      method: "POST",
      body: { returnUrl },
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

/**
 * Return the authenticated user's recent billing payment statuses.
 * `purchases` remains success-only; this history includes processing,
 * cancelled, failed, and succeeded payment rows for user-facing status.
 */
export function listBillingHistory(limit = 20) {
  return fetchDittoAPIOrThrow(
    (userId) =>
      `/api/v5/users/${userId}/billing/history?limit=${encodeURIComponent(limit)}`,
    BillingHistoryResponseSchema
  )
}

export function listReceiptGroups(page = 1, pageSize = 50) {
  return fetchDittoAPIOrThrow(
    (userId) =>
      `/api/v5/users/${userId}/receipts?page=${encodeURIComponent(page)}&pageSize=${encodeURIComponent(pageSize)}`,
    ReceiptGroupsResponseSchema
  )
}

export async function downloadBillingInvoice(paymentId: string): Promise<Blob> {
  const response = await fetchWithDittoHeaders(
    (userId) =>
      `/api/v5/users/${userId}/billing/payments/${encodeURIComponent(paymentId)}/invoice`
  )
  if (!response.ok) {
    throw new Error("Invoice is not available yet.")
  }
  return response.blob()
}
