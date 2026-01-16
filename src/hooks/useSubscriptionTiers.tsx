import { SubscriptionResponseSchema } from "@/api/subscriptions"
import { useDittoQuery } from "@/lib/useDittoQuery"

export function useSubscriptionTiers() {
  return useDittoQuery({
    queryKey: "subscriptionTiers",
    url: "/api/v2/subscriptions",
    schema: SubscriptionResponseSchema,
    requiresAuth: false,
  })
}
