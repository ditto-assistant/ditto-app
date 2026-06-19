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

export const SubscriptionResponseSchema = z.object({
  tiers: z.array(SubscriptionTierSchema),
})

export const RevenueCatRefreshResponseSchema = z
  .object({
    active: z.boolean().optional(),
    planTier: z.number().optional(),
    subscriptionStatus: z.string().optional(),
    testActive: z.boolean().optional(),
    testPlanTier: z.number().optional(),
    testSubscriptionStatus: z.string().optional(),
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

export function refreshRevenueCatSubscription() {
  return fetchDittoAPIOrThrow(
    (userId) => `/api/v2/users/${userId}/billing/revenuecat/refresh`,
    RevenueCatRefreshResponseSchema,
    {
      method: "POST",
    }
  )
}
