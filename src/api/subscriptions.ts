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

export type SubscriptionPrice = z.infer<typeof SubscriptionPriceSchema>
export type SubscriptionTier = z.infer<typeof SubscriptionTierSchema>
export type SubscriptionResponse = z.infer<typeof SubscriptionResponseSchema>

export function getSubscriptionTiers() {
  return fetchDittoAPIOrThrow(
    "/api/v2/subscriptions",
    SubscriptionResponseSchema
  )
}
