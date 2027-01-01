import type { Accessor } from "solid-js"
import { FLAG_WEEKLY_SUBSCRIPTION_LIMITS } from "@/api/features"
import type { BillingResources } from "@/api/billingResources"
import { useCachedFeature } from "@/hooks/useFeatures"

/**
 * The weekly limit to show for a payer, or undefined when weekly limits are
 * off for this account. Every surface reads it here: a snapshot can still hold
 * `weeklyLimit` after the feature is turned off, and one screen must not call
 * a plan weekly while another shows the monthly allowance.
 */
export function useWeeklyLimit(
  resources: Accessor<BillingResources | undefined>
) {
  const enabled = useCachedFeature(FLAG_WEEKLY_SUBSCRIPTION_LIMITS)
  return () => (enabled() ? resources()?.weeklyLimit : undefined)
}
