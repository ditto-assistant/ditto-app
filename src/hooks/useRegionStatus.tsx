import { z } from "zod"
import { useDittoQuery } from "@/lib/useDittoQuery"

// ============================================================================
// Schema
// ============================================================================

/**
 * Schema for the region status response from the models/available endpoint.
 * On success (200): returns available models + region metadata.
 * On 403 with region_blocked: the user is Tier 1 blocked.
 */
const RegionStatusSchema = z.object({
  countryCode: z.string().optional().default(""),
  regionNotice: z.string().nullable().optional().default(null),
  blocked: z.boolean().optional().default(false),
})

export type RegionStatus = z.infer<typeof RegionStatusSchema>

// ============================================================================
// Hook
// ============================================================================

/**
 * Lightweight region status check that runs on app initialization.
 *
 * Calls GET /api/v2/region/status which returns the user's country code,
 * whether they are blocked (Tier 1), and an optional notice (Tier 2).
 *
 * Results are cached for the entire session (staleTime: Infinity).
 */
export function useRegionStatus() {
  const query = useDittoQuery({
    queryKey: "regionStatus",
    url: "/api/v2/region/status",
    schema: RegionStatusSchema,
    staleTime: Infinity,
    gcTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnMount: false,
    fallback: {
      countryCode: "",
      regionNotice: null,
      blocked: false,
    },
  })

  return {
    /** True if user is in a Tier 1 blocked region */
    get isBlocked() {
      if (query.isLoading) return false
      return query.data?.blocked ?? false
    },
    /** ISO country code of the user */
    get countryCode() {
      if (query.isLoading) return ""
      return query.data?.countryCode ?? ""
    },
    /** Optional notice for Tier 2 users with restricted models */
    get regionNotice() {
      if (query.isLoading) return null
      return query.data?.regionNotice ?? null
    },
    /** True while the region check is in progress */
    get isLoading() {
      return query.isLoading
    },
  }
}
