const PAID_PLAN_NAMES_BY_TIER: Readonly<Record<number, string>> = {
  1: "Flex",
  2: "Plus",
  3: "Pro",
}

const V5_PLAN_NAMES_BY_KEY: Readonly<Record<"solo" | "pro", string>> = {
  solo: "Plus",
  pro: "Pro",
}

/**
 * Returns Ditto's display name for an explicit v5 subscription plan key.
 */
export function v5PlanDisplayName(planKey: "solo" | "pro"): string {
  return V5_PLAN_NAMES_BY_KEY[planKey]
}

const LEGACY_PLAN_NAMES_BY_TIER: Readonly<Record<number, RegExp>> = {
  1: /^(?:(?:Spark Ditto|Ditto Spark)(?=$|\s)|Spark(?=\s+(?:plan|tier)\b))/,
  2: /^(?:(?:Strong Ditto|Ditto Strong)(?=$|\s)|Strong(?=\s+(?:plan|tier)\b))/,
  3: /^(?:(?:Hero Ditto|Ditto Hero)(?=$|\s)|Hero(?=\s+(?:plan|tier)\b))/,
}

/**
 * Returns Ditto's presentation name for a paid plan tier.
 *
 * The numeric tier remains the billing and entitlement contract. A fallback is
 * only used for an unknown future tier so existing backend/store metadata can
 * still render without changing product identifiers or checkout payloads.
 */
export function planTierDisplayName(
  planTier: number,
  fallback?: string | null
): string {
  if (planTier <= 0) return "Free"

  const knownName = PAID_PLAN_NAMES_BY_TIER[planTier]
  if (knownName) return knownName

  const normalizedFallback = fallback?.trim()
  if (normalizedFallback) return normalizedFallback

  return `Tier ${planTier}`
}

/**
 * Rebrands a legacy plan name only when it begins structured provider copy as
 * a full "... Ditto" brand or an explicit "... plan/tier" label. Ordinary prose
 * is left unchanged.
 */
export function planTierPresentationText(
  planTier: number,
  text: string
): string {
  const legacyName = LEGACY_PLAN_NAMES_BY_TIER[planTier]
  if (!legacyName) return text
  return text.replace(legacyName, planTierDisplayName(planTier))
}
