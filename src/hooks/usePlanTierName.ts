import { useQuery } from "@tanstack/solid-query"
import { getSubscriptionTiers } from "@/api/subscriptions"

// COMPANY_TIER is the plan tier at which team-company creation unlocks. Mirrors
// the backend plan_limits config (resource='company' first becomes > 0 at tier 3).
// The NUMBER is the gating constant; the NAME is always read from the API below.
export const COMPANY_TIER = 3

// usePlanTierName returns a reactive accessor for a plan tier's display NAME,
// sourced from the subscriptions API (the source of truth) so UI never hardcodes
// "Hero". While the (cached) tiers query is still loading — or if the tier is
// missing — it falls back to "Hero", today's tier-3 name, so copy never renders
// blank; the API value wins as soon as it resolves.
export function usePlanTierName(planTier: number) {
  const tiers = useQuery(() => ({
    queryKey: ["subscriptionTiers"],
    queryFn: getSubscriptionTiers,
    initialData: { tiers: [] },
    initialDataUpdatedAt: 0,
    staleTime: 60 * 60 * 1000,
  }))
  return () => {
    if (tiers.isLoading || tiers.isPending || tiers.status !== "success")
      return "Hero"
    return (
      tiers.data?.tiers.find((t) => t.planTier === planTier)?.name ?? "Hero"
    )
  }
}

// useCompanyTierName: the display name of the tier that unlocks team companies.
export function useCompanyTierName() {
  return usePlanTierName(COMPANY_TIER)
}
