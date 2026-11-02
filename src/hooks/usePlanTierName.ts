import { queryData } from "@/lib/queryData"
import { useQuery } from "@tanstack/solid-query"
import { getSubscriptionTiers } from "@/api/subscriptions"
import { planTierDisplayName } from "@/lib/planTierNames"

// COMPANY_TIER is the plan tier at which team-company creation unlocks. Mirrors
// the backend plan_limits config (resource='company' first becomes > 0 at tier 3).
// The number is the gating contract; its user-facing name comes from the
// presentation map below.
export const COMPANY_TIER = 3

// usePlanTierName returns a reactive accessor for a plan tier's presentation
// name. The numeric plan tier remains the API/entitlement contract; the API name
// is retained only as a fallback for unknown future tiers.
export function usePlanTierName(planTier: number) {
  const tiers = useQuery(() => ({
    queryKey: ["subscriptionTiers"],
    queryFn: getSubscriptionTiers,
    initialData: { tiers: [] },
    initialDataUpdatedAt: 0,
    staleTime: 60 * 60 * 1000,
  }))
  return () => {
    const apiName =
      tiers.isPending || tiers.status !== "success"
        ? undefined
        : queryData(tiers)?.tiers.find((tier) => tier.planTier === planTier)
            ?.name
    return planTierDisplayName(planTier, apiName)
  }
}

// useCompanyTierName: the display name of the tier that unlocks team companies.
export function useCompanyTierName() {
  return usePlanTierName(COMPANY_TIER)
}
