import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

export const BillingFeaturesSchema = z.object({
  review: z.boolean(),
  parallelReviews: z.boolean().optional(),
  customDomains: z.boolean(),
  remoteControl: z.boolean(),
  manualModels: z.boolean().optional(),
  paidChatConnections: z.boolean().optional(),
})
export const ResourceAllowanceSchema = z.object({
  resource: z.string(),
  quantityUnit: z.string(),
  included: z.number().nonnegative(),
  creditUnitsPerQuantity: z.number().nonnegative(),
  rateQuantity: z.number().positive(),
})
export const BillingPlanSchema = z.object({
  weeklyCreditUnits: z.number().int().positive().optional(),
  planKey: z.string(),
  planVersion: z.string(),
  billingModel: z.literal("flexible_credits").optional(),
  purchaseType: z.enum(["free", "deposit", "subscription"]).optional(),
  depositAmountCents: z.number().int().nonnegative().optional(),
  includedSeats: z.number().int().positive().optional(),
  additionalSeatAmountCents: z.number().int().nonnegative().optional(),
  additionalSeatCreditUnits: z.number().nonnegative().optional(),
  name: z.string(),
  monthlyAmountCents: z.number().int().nonnegative(),
  minimumSeats: z.number().int().positive(),
  traceRetentionDays: z.number().int().nonnegative(),
  resources: z.array(ResourceAllowanceSchema),
  capacities: z.array(
    z.object({
      resource: z.string(),
      limit: z.number().int(),
      perSeat: z.boolean(),
    })
  ),
  features: BillingFeaturesSchema,
})
export const BillingPlansSchema = z.object({
  enabled: z.boolean(),
  hostedSubscriptions: z.boolean().optional(),
  planVersion: z.string().optional(),
  billingModel: z.literal("flexible_credits").optional(),
  creditUnitsPerUSD: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  plans: z.array(BillingPlanSchema),
})
export const BillingResourcesSchema = z.object({
  enabled: z.boolean(),
  status: z.enum([
    "active",
    "legacy",
    "unavailable",
    "unfunded",
    "payment_required",
  ]),
  creditUnitsPerUSD: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  payerScope: z.enum(["personal", "company"]),
  payerId: z.string(),
  planVersion: z.string(),
  billingModel: z.literal("flexible_credits").optional(),
  fundingOwnerUID: z.string().optional(),
  purchaseType: z.enum(["free", "deposit", "subscription"]).optional(),
  ownerFunded: z.boolean().optional(),
  actorLicensed: z.boolean().optional(),
  flexibleAllowance: z
    .object({
      granted: z.number().nonnegative(),
      used: z.number().nonnegative(),
      reserved: z.number().nonnegative(),
      remaining: z.number().nonnegative(),
    })
    .optional(),
  weeklyLimit: z
    .object({
      weekStart: z.string(),
      weekEnd: z.string(),
      resetDay: z.string(),
      included: z.number().nonnegative(),
      bonusIncluded: z.number().nonnegative(),
      totalLimit: z.number().nonnegative(),
      used: z.number().nonnegative(),
      reserved: z.number().nonnegative(),
      remaining: z.number().nonnegative(),
      unlimitedActive: z.boolean(),
      unlimitedUntil: z.string().optional(),
      configId: z.string().optional(),
      migrationNotice: z
        .object({
          migratedAt: z.string(),
          firstWeekStart: z.string(),
          monthlyPeriodEnd: z.string(),
          monthlyRemainingCredits: z.number().nonnegative(),
          graceCredits: z.number().nonnegative(),
          remainingWeeks: z.number().int().positive(),
        })
        .optional(),
    })
    .optional(),
  planKey: z.string(),
  planName: z.string(),
  paidSeats: z.number().int().nonnegative(),
  periodStart: z.string(),
  periodEnd: z.string(),
  resources: z.array(
    ResourceAllowanceSchema.extend({
      used: z.number().nonnegative(),
      reserved: z.number().nonnegative(),
      remaining: z.number().nonnegative(),
      usedDecimal: z.number().nonnegative().optional(),
    })
  ),
  capacities: z.array(
    z.object({
      resource: z.string(),
      limit: z.number().int(),
      used: z.number().nonnegative(),
      reserved: z.number().nonnegative(),
      graceUntil: z.string().optional(),
    })
  ),
  wallet: z.object({
    balance: z.number(),
    reserved: z.number().nonnegative(),
    available: z.number(),
    debt: z.number().nonnegative(),
    overageEnabled: z.boolean(),
    spendingBudgetCreditUnits: z.number().nonnegative(),
    paymentHold: z.boolean().optional(),
  }),
  features: BillingFeaturesSchema,
  legacy: z
    .object({ planTier: z.number().int(), priceId: z.string() })
    .optional(),
})
export type BillingPlan = z.infer<typeof BillingPlanSchema>
export type BillingPlans = z.infer<typeof BillingPlansSchema>
export type BillingResources = z.infer<typeof BillingResourcesSchema>
export type ResourceAllowance = z.infer<typeof ResourceAllowanceSchema>

export function billingResourcesURL(companyId?: string) {
  return `/api/v5/billing/resources${companyId ? `?companyId=${encodeURIComponent(companyId)}` : ""}`
}
export function getBillingResources(companyId?: string) {
  return fetchDittoAPIOrThrow(
    billingResourcesURL(companyId),
    BillingResourcesSchema
  )
}
export function getBillingPlans() {
  return fetchDittoAPIOrThrow("/api/v5/billing/plans", BillingPlansSchema)
}
export function updateResourceSpending(
  settings: {
    overageEnabled: boolean
    spendingBudgetCreditUnits: number
  },
  companyId?: string
) {
  return fetchDittoAPIOrThrow(
    `/api/v5/billing/resources/settings${companyId ? `?companyId=${encodeURIComponent(companyId)}` : ""}`,
    BillingResourcesSchema,
    { method: "PATCH", body: settings }
  )
}

/** Catalog keys/version, rather than historic numeric tiers, own eligibility. */
export function hasBillingFeature(
  snapshot: BillingResources | undefined,
  feature: keyof BillingResources["features"]
) {
  return (
    !!snapshot &&
    ["active", "legacy"].includes(snapshot.status) &&
    snapshot.features[feature] === true
  )
}
/** Preserve known legacy contracts; do not expose manual models before access resolves. */
export function flexiblePlanRestricts(
  snapshot: BillingResources | undefined,
  feature: "manualModels" | "paidChatConnections"
): boolean {
  if (!snapshot) return true
  // An org with no owner Pro plan reports no billing model, but the server
  // still refuses manual models there; offering them breaks every turn.
  if (feature === "manualModels" && snapshot.status === "unfunded") return true
  if (
    feature === "manualModels" &&
    snapshot.billingModel === "flexible_credits" &&
    !["active", "legacy"].includes(snapshot.status)
  )
    return true
  return (
    snapshot.billingModel === "flexible_credits" &&
    !hasBillingFeature(snapshot, feature)
  )
}
/** Chat providers whose own key lets any plan pick that key's models. */
const OWN_MODEL_KEY_PROVIDERS = new Set([
  "openrouter",
  "gm",
  "openai",
  "claude",
  "chutes",
  "engy",
  "google-ai",
])

/** Whether the caller holds an enabled original key for a chat provider. */
export function hasOwnModelKey(
  keys:
    | readonly {
        provider: string
        label: string
        enabled: boolean
        configured: boolean
      }[]
    | undefined
): boolean {
  return (keys ?? []).some(
    (key) =>
      key.enabled &&
      key.configured &&
      key.label === "" &&
      OWN_MODEL_KEY_PROVIDERS.has(key.provider)
  )
}

/**
 * What the caller may pick by hand. Pro and legacy plans pick any model.
 * Every other plan picks Auto, plus any model its own provider keys run,
 * because Ditto pays nothing for those; the backend lists only those models.
 */
export type ManualModelAccess = "all" | "own_keys" | "auto"

export function manualModelAccess(
  snapshot: BillingResources | undefined,
  keys: Parameters<typeof hasOwnModelKey>[0]
): ManualModelAccess {
  if (!flexiblePlanRestricts(snapshot, "manualModels")) return "all"
  return snapshot && hasOwnModelKey(keys) ? "own_keys" : "auto"
}
/** Convert budget dollars at credit-unit precision; never round authorized spending up. */
export function dollarsToCreditUnits(
  value: string,
  creditUnitsPerUSD: number
): number | null {
  if (!Number.isSafeInteger(creditUnitsPerUSD) || creditUnitsPerUSD <= 0)
    return null
  const input = value.trim()
  if (input.length > 100 || !/^\d+(?:\.\d{1,18})?$/.test(input)) return null
  const [whole, fraction = ""] = input.split(".")
  const scale = 10n ** BigInt(fraction.length)
  const amount =
    (BigInt(whole!) * scale + BigInt(fraction || "0")) *
    BigInt(creditUnitsPerUSD)
  // Reject inexact input rather than silently changing the chosen cap.
  // A positive fractional unit must never truncate to a zero spending budget.
  // Exact zero is valid for an optional team credit allowance.
  if (amount % scale !== 0n) return null
  const units = amount / scale
  return units <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(units) : null
}
export function billedSeatQuantity(value: string): number | null {
  if (!/^[1-9]\d*$/.test(value.trim())) return null
  const seats = Number(value)
  return Number.isSafeInteger(seats) ? seats : null
}
