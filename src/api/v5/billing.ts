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

export const OverageConfigResponseSchema = z.object({
  enabled: z.boolean(),
  limitCents: z.number(),
  usedCents: z.number(),
  stopAtZero: z.boolean(),
  monthlyPlanCents: z.number(),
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

export const BillingUsageDimensionSchema = z.object({
  dimension: z.string(),
  meterName: z.string(),
  eventName: z.string(),
  receiptCount: z.number(),
  dittoTokenCost: z.number(),
  usageUnits: z.number(),
  estimatedCostCents: z.number(),
  estimatedMeterCents: z.number(),
  firstReceiptAt: z.string().optional().default(""),
  lastReceiptAt: z.string().optional().default(""),
})

export const BillingUsageSummarySchema = z.object({
  periodStart: z.string(),
  periodEnd: z.string(),
  totalReceiptCount: z.number(),
  totalDittoTokenCost: z.number(),
  totalUsageUnits: z.number(),
  estimatedCostCents: z.number(),
  estimatedMeterCents: z.number(),
  dimensions: z.array(BillingUsageDimensionSchema),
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
export type OverageConfig = z.infer<typeof OverageConfigResponseSchema>
export type BillingPayment = z.infer<typeof BillingPaymentSchema>
export type BillingHistory = z.infer<typeof BillingHistoryResponseSchema>
export type BillingPortalSession = z.infer<
  typeof BillingPortalSessionResponseSchema
>
export type BillingUsageDimension = z.infer<typeof BillingUsageDimensionSchema>
export type BillingUsageSummary = z.infer<typeof BillingUsageSummarySchema>
export type ReceiptLineItem = z.infer<typeof ReceiptLineItemSchema>
export type ReceiptGroupItem = z.infer<typeof ReceiptGroupItemSchema>
export type ReceiptGroupsResponse = z.infer<typeof ReceiptGroupsResponseSchema>
export type OverageConfigUpdate = {
  enabled?: boolean
}
export type DodoPlanCode = "usage"
export type CheckoutSessionSource = "manual" | "migration" | "subscription"
export type BillingPortalTarget = "overview" | "subscription" | "usage_summary"
export interface CheckoutSessionRedirects {
  returnUrl: string
  cancelUrl: string
}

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
  const isPayAsYouGoSetup = source === "subscription"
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

export function createSubscriptionCheckoutSession(
  plan: DodoPlanCode = "usage",
  redirects: CheckoutSessionRedirects = currentBillingRedirects("subscription")
) {
  return fetchDittoAPIOrThrow(
    (userId) => `/api/v5/users/${userId}/billing/checkout-session`,
    CheckoutSessionResponseSchema,
    {
      method: "POST",
      body: { source: "subscription", plan, ...redirects },
    }
  )
}

export function createBillingPortalSession(
  target: BillingPortalTarget = "overview",
  returnUrl = currentBillingPortalReturnURL()
) {
  return fetchDittoAPIOrThrow(
    (userId) => `/api/v5/users/${userId}/billing/portal-session`,
    BillingPortalSessionResponseSchema,
    {
      method: "POST",
      body: { returnUrl, target },
    }
  )
}

/**
 * Partial update of the user's overage preference. When enabled, usage can
 * continue past zero up to the current plan's overage cap.
 */
export function updateOverageConfig(partial: OverageConfigUpdate) {
  return fetchDittoAPIOrThrow(
    (userId) => `/api/v5/users/${userId}/billing/overage`,
    OverageConfigResponseSchema,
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
