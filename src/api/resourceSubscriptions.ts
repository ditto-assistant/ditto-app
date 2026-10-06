import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

export const ResourceSubscriptionSchema = z.object({
  available: z.boolean(),
  testOnlyEconomics: z.boolean().optional().default(false),
  planVersion: z.string(),
  // No-contract and legacy responses used an empty string before the server
  // omitted this optional field. Normalize only that known representation.
  billingModel: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.enum(["resource_buckets", "flexible_credits"]).optional()
  ),
  includedSeats: z.number().int().nonnegative().optional(),
  fundingOwnerUID: z.string().optional(),
  planKey: z.string(),
  legacy: z.boolean(),
  status: z.string(),
  paidSeats: z.number().int().nonnegative(),
  assignedSeats: z.number().int().nonnegative(),
  extraSpaceSlots: z.number().int().nonnegative().optional(),
  assignedMemberUIDs: z.array(z.string()),
  periodStart: z.string(),
  periodEnd: z.string(),
  price: z
    .object({
      available: z.boolean().optional(),
      amountCents: z.number().int(),
      currency: z.string(),
      interval: z.enum(["month", "year", ""]),
    })
    .refine((price) => price.available === false || price.interval !== "", {
      message: "A known price must include its billing interval",
    }),
  pendingChange: z
    .object({
      planKey: z.string(),
      paidSeats: z.number().int(),
      effectiveAt: z.string(),
    })
    .nullable(),
})
export const SubscriptionChangeQuoteSchema = z.object({
  amountDueCents: z.number().int(),
  currency: z.string(),
  effectiveAt: z.string(),
  planKey: z.string(),
  paidSeats: z.number().int(),
  interval: z.enum(["month", "year"]),
  effective: z.enum(["renewal", "immediate"]),
  prorationDate: z.number().int(),
  quoteId: z.string(),
  expiresAt: z.string().optional(),
})
export type ResourceSubscription = z.infer<typeof ResourceSubscriptionSchema>
export type SubscriptionChangeQuote = z.infer<
  typeof SubscriptionChangeQuoteSchema
>
export type SubscriptionChange = {
  planKey: string
  paidSeats: number
  interval: "month" | "year"
  effective: "renewal" | "immediate"
}
export function resourceSubscriptionURL(companyId?: string) {
  return (userId: string) =>
    companyId
      ? `/api/v5/companies/${encodeURIComponent(companyId)}/billing/subscription`
      : `/api/v5/users/${encodeURIComponent(userId)}/billing/subscription`
}
function subscriptionActionURL(action: string, companyId?: string) {
  const base = resourceSubscriptionURL(companyId)
  return (userId: string) => `${base(userId)}/${action}`
}
export function getResourceSubscription(companyId?: string) {
  return fetchDittoAPIOrThrow(
    resourceSubscriptionURL(companyId),
    ResourceSubscriptionSchema
  )
}
export function startResourceCheckout(
  planKey: string,
  paidSeats: number,
  companyId?: string,
  interval: "month" | "year" = "month"
) {
  return fetchDittoAPIOrThrow(
    subscriptionActionURL("checkout", companyId),
    z.object({ url: z.string().url() }),
    {
      method: "POST",
      body: {
        planKey,
        interval,
        paidSeats,
        returnUrl: `${window.location.origin}/settings/usage`,
      },
    }
  )
}
export const ResourceCheckoutPreviewSchema = z.object({
  payerScope: z.enum(["personal", "company"]),
  payerId: z.string().min(1),
  ready: z.literal(true),
  planVersion: z.string(),
  planKey: z.string(),
  interval: z.enum(["month", "year"]),
  paidSeats: z.number().int().positive(),
  amountCents: z.number().int().nonnegative(),
  currency: z.literal("usd"),
})
export function previewResourceCheckout(
  planKey: string,
  paidSeats: number,
  companyId?: string,
  interval: "month" | "year" = "month",
  planVersion?: string
) {
  return fetchDittoAPIOrThrow(
    subscriptionActionURL("checkout/preview", companyId),
    ResourceCheckoutPreviewSchema,
    {
      method: "POST",
      body: {
        planKey,
        paidSeats,
        interval,
        ...(planVersion ? { planVersion } : {}),
        returnUrl: `${window.location.origin}/settings/usage`,
      },
    }
  )
}
export function previewSubscriptionChange(
  change: SubscriptionChange,
  companyId?: string
) {
  return fetchDittoAPIOrThrow(
    subscriptionActionURL("preview", companyId),
    SubscriptionChangeQuoteSchema,
    { method: "POST", body: change }
  )
}
export function confirmSubscriptionChange(
  change: SubscriptionChange,
  quoteId: string,
  companyId?: string
) {
  return fetchDittoAPIOrThrow(
    subscriptionActionURL("change", companyId),
    z.object({
      subscription: ResourceSubscriptionSchema,
      invoiceUrl: z.string().url().optional(),
    }),
    { method: "POST", body: { ...change, quoteId, explicitConsent: true } }
  )
}
export function assignBusinessSeat(
  companyId: string,
  memberUID: string,
  assigned: boolean
) {
  return fetchDittoAPIOrThrow(
    (userId) =>
      `${resourceSubscriptionURL(companyId)(userId)}/seats/${encodeURIComponent(memberUID)}`,
    z.unknown(),
    { method: "PUT", body: { assigned } }
  )
}

export const SpaceAddonQuoteSchema = z.object({
  quoteId: z.string(),
  quantity: z.number().int().nonnegative(),
  amountDueCents: z.number().int().nonnegative(),
  monthlyAmountCents: z.number().int().nonnegative(),
  currency: z.literal("usd"),
  effectiveAt: z.string(),
  expiresAt: z.string().datetime({ offset: true }),
})
export type SpaceAddonQuote = z.infer<typeof SpaceAddonQuoteSchema>
export function previewSpaceAddon(quantity: number, companyId?: string) {
  return fetchDittoAPIOrThrow(
    subscriptionActionURL("spaces/preview", companyId),
    SpaceAddonQuoteSchema,
    { method: "POST", body: { quantity } }
  )
}
export function confirmSpaceAddon(
  quantity: number,
  quoteId: string,
  companyId?: string
) {
  return fetchDittoAPIOrThrow(
    subscriptionActionURL("spaces/change", companyId),
    z.object({
      url: z.string().url().optional(),
      invoiceUrl: z.string().url().optional(),
    }),
    {
      method: "POST",
      body: {
        quantity,
        quoteId,
        explicitConsent: true,
        returnUrl: `${window.location.origin}/settings/usage`,
      },
    }
  )
}
