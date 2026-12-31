import { z } from "zod"
import { HttpsUrlSchema } from "@/api/httpsUrl"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { isNativePlatform } from "@/lib/platform"
import { shareableAppOrigin } from "@/lib/spaceLink"

export const ResourceSubscriptionSchema = z.object({
  available: z.boolean(),
  testOnlyEconomics: z.boolean().optional().default(false),
  planVersion: z.string(),
  // No-contract and legacy responses used an empty string before the server
  // omitted this optional field. Normalize only that known representation.
  billingModel: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.literal("flexible_credits").optional()
  ),
  includedSeats: z.number().int().nonnegative().optional(),
  fundingOwnerUID: z.string().optional(),
  // An unknown store from a newer backend must not reject the whole
  // subscription; callers fall back to the generic-store path.
  nativeStore: z.enum(["apple", "google_play"]).optional().catch(undefined),
  planKey: z.string(),
  // Locked SN118 alpha pays for this plan: nothing is charged.
  alphaLock: z.boolean().optional(),
  legacy: z.boolean(),
  status: z.string(),
  paidSeats: z.number().int().nonnegative(),
  assignedSeats: z.number().int().nonnegative(),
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
/**
 * Stripe returns the browser here. Native builds hand billing (subscriptions
 * and Flex deposits) to the external browser and never open web checkout, so
 * their bundle origin (capacitor://localhost) is never sent as an unreachable
 * return URL.
 */
export function checkoutReturnUrl(): string {
  if (isNativePlatform())
    throw new Error("Manage subscriptions on the web on this platform.")
  return `${shareableAppOrigin()}/settings/usage`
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
    z.object({ url: HttpsUrlSchema }),
    {
      method: "POST",
      body: {
        planKey,
        interval,
        paidSeats,
        returnUrl: checkoutReturnUrl(),
      },
    }
  )
}
/** Stripe owns billing details and final subscription confirmation. */
export function startHostedSubscription(
  planKey: string,
  paidSeats: number,
  companyId?: string,
  interval: "month" | "year" = "month"
) {
  return fetchDittoAPIOrThrow(
    subscriptionActionURL("hosted-checkout", companyId),
    z.object({ url: HttpsUrlSchema }),
    {
      method: "POST",
      body: {
        planKey,
        interval,
        paidSeats,
        returnUrl: checkoutReturnUrl(),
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
        returnUrl: checkoutReturnUrl(),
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
      invoiceUrl: HttpsUrlSchema.optional(),
    }),
    { method: "POST", body: { ...change, quoteId, explicitConsent: true } }
  )
}
export function assignOrgSeat(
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
