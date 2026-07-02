import { z } from "zod"

// Resource keys mirror the backend plan_limits.resource values.
export const RESOURCE_DEDICATED_GRAPH = "dedicated_graph"
export const RESOURCE_APP = "app"
export const RESOURCE_COMPANY = "company"

// limit = -1 means unlimited.
export const EntitlementUsageSchema = z.object({
  resource: z.string(),
  limit: z.number().int(),
  used: z.number().int().nonnegative(),
})
export type EntitlementUsage = z.infer<typeof EntitlementUsageSchema>

export const EntitlementsResponseSchema = z.object({
  tier: z.number().int(),
  entitlements: z.array(EntitlementUsageSchema).default([]),
})
export type EntitlementsResponse = z.infer<typeof EntitlementsResponseSchema>

export const UNLIMITED = -1

/** True when the user is at/over the limit for a resource (false if unlimited). */
export function atLimit(u: EntitlementUsage | undefined): boolean {
  if (!u || u.limit === UNLIMITED) return false
  return u.used >= u.limit
}

/** "3 of 5" style label, or null when unlimited/unknown (caller hides the badge). */
export function usageLabel(u: EntitlementUsage | undefined): string | null {
  if (!u || u.limit === UNLIMITED) return null
  return `${u.used} of ${u.limit}`
}
