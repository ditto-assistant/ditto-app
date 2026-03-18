import { z } from "zod"
import { useAuth } from "@/hooks/useAuth"
import { createQuery } from "@tanstack/solid-query"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { ProblemDetailError } from "@/types/errors"

// ============================================================================
// Schema
// ============================================================================

const RegionStatusSchema = z.object({
  countryCode: z.string().optional().default(""),
  regionNotice: z.string().nullable().optional().default(null),
  blocked: z.boolean().optional().default(false),
})

export type RegionStatus = z.infer<typeof RegionStatusSchema>

const REGION_BLOCKED_TYPE = "https://heyditto.ai/problems/region-blocked"

// ============================================================================
// Hook
// ============================================================================

/**
 * Lightweight region status check that runs on app initialization.
 *
 * For Tier 1 blocked users: the geoblock middleware returns a 451
 * (Unavailable For Legal Reasons) application/problem+json response
 * which we parse into {blocked: true}.
 *
 * For Tier 2 users: the handler returns {countryCode, regionNotice}.
 *
 * Results are cached for the entire session (staleTime: Infinity).
 */
export function useRegionStatus() {
  const { user: authUser } = useAuth()

  const query = createQuery(() => {
    const userId = authUser()?.uid
    return {
      queryKey: ["regionStatus", userId],
      queryFn: async (): Promise<RegionStatus> => {
        try {
          const result = await fetchDittoAPI(
            "/api/v4/region/status",
            RegionStatusSchema
          )
          if (result.err) {
            return { countryCode: "", regionNotice: null, blocked: false }
          }
          return (
            result.ok ?? { countryCode: "", regionNotice: null, blocked: false }
          )
        } catch (e) {
          if (e instanceof ProblemDetailError) {
            if (e.problem.type === REGION_BLOCKED_TYPE) {
              return {
                countryCode: (e.problem.country as string) ?? "",
                regionNotice: null,
                blocked: true,
              }
            }
          }
          return { countryCode: "", regionNotice: null, blocked: false }
        }
      },
      enabled: !!userId,
      staleTime: Infinity,
      gcTime: Infinity,
      refetchOnWindowFocus: false,
      refetchOnMount: false,
    }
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
