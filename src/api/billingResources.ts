import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

export const BillingFeaturesSchema = z.object({
  review: z.boolean(),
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
  planKey: z.string(),
  planVersion: z.string(),
  billingModel: z.enum(["resource_buckets", "flexible_credits"]).optional(),
  purchaseType: z.enum(["free", "deposit", "subscription"]).optional(),
  depositAmountCents: z.number().int().nonnegative().optional(),
  includedRetentionBytes: z.number().int().nonnegative().optional(),
  includedSeats: z.number().int().positive().optional(),
  additionalSeatAmountCents: z.number().int().nonnegative().optional(),
  additionalSeatCreditUnits: z.number().nonnegative().optional(),
  name: z.string(),
  monthlyAmountCents: z.number().int().nonnegative(),
  payerScope: z.enum(["personal", "company"]),
  perSeat: z.boolean(),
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
  planVersion: z.string().optional(),
  billingModel: z.enum(["resource_buckets", "flexible_credits"]).optional(),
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
  billingModel: z.enum(["resource_buckets", "flexible_credits"]).optional(),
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
    hostingSpendEnabled: z.boolean().optional(),
    paymentHold: z.boolean().optional(),
  }),
  features: BillingFeaturesSchema,
  legacy: z
    .object({ planTier: z.number().int(), priceId: z.string() })
    .optional(),
  storageUsage: z
    .object({
      usedGBMonths: z.number().nonnegative(),
      excessGBMonths: z.number().nonnegative(),
      chargedCreditUnits: z.number().nonnegative(),
      usedBytes: z.number().nonnegative(),
      reservedBytes: z.number().nonnegative(),
      databaseBytes: z.number().nonnegative().optional(),
      objectBytes: z.number().nonnegative().optional(),
      vectorBytes: z.number().nonnegative().optional(),
      includedRetentionBytes: z.number().nonnegative().optional(),
      softQuotaBytes: z.number().nonnegative().optional(),
      overageEnabled: z.boolean().optional(),
      overageCreditUnitsPerGBMonth: z.number().nonnegative().optional(),
      reconciled: z.boolean(),
    })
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
    hostingSpendEnabled?: boolean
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
  // Exact zero is valid: it blocks paid overage while leaving included usage available.
  if (amount % scale !== 0n) return null
  const units = amount / scale
  return units <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(units) : null
}
export function allowanceQuantity(
  resource: ResourceAllowance,
  creditUnitsPerUSD: number
): number {
  if (resource.quantityUnit === "active_second") return resource.included / 60
  if (resource.quantityUnit === "credit_unit")
    return resource.included / creditUnitsPerUSD
  return resource.included
}
export function capacityQuantity(resource: string, quantity: number): number {
  return resource === "managed_object_bytes"
    ? quantity / 1_000_000_000
    : quantity
}
export function billedSeatQuantity(value: string): number | null {
  if (!/^[1-9]\d*$/.test(value.trim())) return null
  const seats = Number(value)
  return Number.isSafeInteger(seats) ? seats : null
}
