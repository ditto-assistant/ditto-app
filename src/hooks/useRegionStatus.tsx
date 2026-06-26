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

type RegionStatus = z.infer<typeof RegionStatusSchema>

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
        const result = await fetchDittoAPI(
          "/api/v4/region/status",
          RegionStatusSchema
        )
        if (result.err instanceof ProblemDetailError) {
          if (result.err.problem.type === REGION_BLOCKED_TYPE) {
            return {
              countryCode: (result.err.problem.country as string) ?? "",
              regionNotice: null,
              blocked: true,
            }
          }
        }
        if (result.err) {
          return { countryCode: "", regionNotice: null, blocked: false }
        }
        return (
          result.ok ?? { countryCode: "", regionNotice: null, blocked: false }
        )
      },
      enabled: !!userId,
      staleTime: Infinity,
      gcTime: Infinity,
      refetchOnWindowFocus: false,
      refetchOnMount: false,
    }
  })

  // NOTE: guard with isPending, not just isLoading. A persisted query rehydrating
  // from the PersistQueryClientProvider cache (or one just after a re-key) is
  // status:"pending" with fetchStatus:"idle" — isLoading is FALSE but .data is
  // undefined, and reading it STILL suspends. RegionGate reads isBlocked in
  // render and wraps the whole app, so an isLoading-only guard let that read
  // suspend the app-wide <Suspense fallback={AppSkeleton}>, remounting the entire
  // shell on the home transition (#1845).
  const settled = () => !query.isLoading && !query.isPending
  return {
    /** True if user is in a Tier 1 blocked region */
    get isBlocked() {
      return settled() ? (query.data?.blocked ?? false) : false
    },
    /** ISO country code of the user */
    get countryCode() {
      return settled() ? (query.data?.countryCode ?? "") : ""
    },
    /** Optional notice for Tier 2 users with restricted models */
    get regionNotice() {
      return settled() ? (query.data?.regionNotice ?? null) : null
    },
    /** True while the region check is in progress */
    get isLoading() {
      return query.isLoading
    },
  }
}
