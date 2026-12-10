import { z } from "zod"
import { HttpsUrlSchema } from "@/api/httpsUrl"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { shareableAppOrigin } from "@/lib/spaceLink"

const SubscriptionPriceSchema = z.object({
  lookupKey: z.string(),
  amount: z.number(),
  currency: z.string(),
  interval: z.enum(["month", "year"]),
})

const SubscriptionTierSchema = z.object({
  name: z.string(),
  description: z.string(),
  features: z.array(z.string()),
  prices: z.array(SubscriptionPriceSchema),
  mostPopular: z.boolean(),
  planTier: z.number(),
})

const SubscriptionStatusSchema = z.enum([
  "free",
  "active",
  "trialing",
  "incomplete",
  "incomplete_expired",
  "past_due",
  "canceled",
  "unpaid",
])

const BillingProviderSchema = z.enum(["none", "stripe", "revenuecat"])

export const SubscriptionResponseSchema = z.object({
  tiers: z.array(SubscriptionTierSchema),
})

export const RevenueCatRefreshResponseSchema = z
  .object({
    active: z.boolean().optional(),
    balance: z.number().optional(),
    billingProvider: BillingProviderSchema.optional(),
    cancelAtPeriodEnd: z.boolean().optional(),
    currentPeriodEnd: z.coerce.date().optional(),
    planKey: z.string().optional(),
    planTier: z.number().optional(),
    planVersion: z.string().optional(),
    productId: z.string().optional(),
    subscriptionStatus: SubscriptionStatusSchema.optional(),
    testActive: z.boolean().optional(),
    testBalance: z.number().optional(),
    testCurrentPeriodEnd: z.coerce.date().optional(),
    testPlanKey: z.string().optional(),
    testPlanTier: z.number().optional(),
    testPlanVersion: z.string().optional(),
    testProductId: z.string().optional(),
    testSubscriptionStatus: z.string().optional(),
    trialEnd: z.coerce.date().optional(),
  })
  .passthrough()

export type SubscriptionTier = z.infer<typeof SubscriptionTierSchema>
export type RevenueCatRefreshResponse = z.infer<
  typeof RevenueCatRefreshResponseSchema
>

const SessionURLResponseSchema = z.object({
  url: HttpsUrlSchema,
})

// Stripe returns the user here after checkout/portal. The backend appends its
// own status params (success/portalReturn) and the path-based router restores
// the Usage settings surface from this path. Non-http(s) shells (such as the
// bundled desktop origin `ditto-desktop://app`) fall back to the public web
// app origin because Stripe requires an HTTP(S) return URL.
function billingReturnURL() {
  return `${shareableAppOrigin()}/settings/usage`
}

export interface CreateSubscriptionCheckoutSessionParams {
  email?: string
  lookupKey: string
  planTier: number
}

export interface CreateBillingPortalSessionParams {
  stripeCustomerID?: string
  sessionID?: string
}

export function getSubscriptionTiers() {
  return fetchDittoAPIOrThrow(
    "/api/v2/subscriptions",
    SubscriptionResponseSchema
  )
}

export function createSubscriptionCheckoutSession(
  params: CreateSubscriptionCheckoutSessionParams
) {
  return fetchDittoAPIOrThrow(
    (userId) => `/api/v3/users/${userId}/billing/subscription-checkout`,
    SessionURLResponseSchema,
    {
      method: "POST",
      body: {
        email: params.email,
        lookupKey: params.lookupKey,
        planTier: params.planTier,
        baseURL: billingReturnURL(),
      },
    }
  )
}

export function createBillingPortalSession(
  params: CreateBillingPortalSessionParams = {}
) {
  return fetchDittoAPIOrThrow(
    (userId) => `/api/v3/users/${userId}/billing/portal`,
    SessionURLResponseSchema,
    {
      method: "POST",
      body: {
        baseURL: billingReturnURL(),
        stripeCustomerID: params.stripeCustomerID,
        sessionID: params.sessionID,
      },
    }
  )
}

export function refreshRevenueCatSubscription() {
  return fetchDittoAPIOrThrow(
    (userId) => `/api/v2/users/${userId}/billing/revenuecat/refresh`,
    RevenueCatRefreshResponseSchema,
    {
      method: "POST",
    }
  )
}
