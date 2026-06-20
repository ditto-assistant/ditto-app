import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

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
    planTier: z.number().optional(),
    subscriptionStatus: SubscriptionStatusSchema.optional(),
    testActive: z.boolean().optional(),
    testBalance: z.number().optional(),
    testCurrentPeriodEnd: z.coerce.date().optional(),
    testPlanTier: z.number().optional(),
    testSubscriptionStatus: z.string().optional(),
    trialEnd: z.coerce.date().optional(),
  })
  .passthrough()

export type SubscriptionTier = z.infer<typeof SubscriptionTierSchema>
export type RevenueCatRefreshResponse = z.infer<
  typeof RevenueCatRefreshResponseSchema
>

const SessionURLResponseSchema = z.object({
  url: z.string().url(),
})

export interface CreateSubscriptionCheckoutSessionParams {
  email?: string
  lookupKey: string
  planTier: number
}

export interface CreateBillingPortalSessionParams {
  stripeCustomerID?: string
  sessionID?: string
}

export interface RefreshRevenueCatSubscriptionParams {
  grantSandboxPurchase?: boolean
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
    (userId) => `/api/v2/users/${userId}/billing/subscription-checkout`,
    SessionURLResponseSchema,
    {
      method: "POST",
      body: {
        email: params.email,
        lookupKey: params.lookupKey,
        planTier: params.planTier,
        baseURL: `${window.location.origin}${window.location.pathname}`,
      },
    }
  )
}

export function createBillingPortalSession(
  params: CreateBillingPortalSessionParams = {}
) {
  return fetchDittoAPIOrThrow(
    (userId) => `/api/v2/users/${userId}/billing/portal`,
    SessionURLResponseSchema,
    {
      method: "POST",
      body: {
        baseURL: `${window.location.origin}${window.location.pathname}`,
        stripeCustomerID: params.stripeCustomerID,
        sessionID: params.sessionID,
      },
    }
  )
}

export function refreshRevenueCatSubscription(
  params: RefreshRevenueCatSubscriptionParams = {}
) {
  return fetchDittoAPIOrThrow(
    (userId) => `/api/v2/users/${userId}/billing/revenuecat/refresh`,
    RevenueCatRefreshResponseSchema,
    params.grantSandboxPurchase
      ? {
          method: "POST",
          body: {
            grantSandboxPurchase: true,
          },
        }
      : {
          method: "POST",
        }
  )
}
