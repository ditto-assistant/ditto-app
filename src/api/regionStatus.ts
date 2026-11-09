import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { getErrorCode, ProblemDetailError } from "@/types/errors"

export const RegionStatusSchema = z.object({
  countryCode: z.string().optional().default(""),
  regionNotice: z.string().nullable().optional().default(null),
  blocked: z.boolean().optional().default(false),
})

export type RegionStatus = z.infer<typeof RegionStatusSchema>

/** RFC 9457 `type` of the backend geoblock's 451 response. */
export const REGION_BLOCKED_TYPE = "https://heyditto.ai/problems/region-blocked"
/** Machine `code` of the same response (backend middleware.RegionBlockedCode). */
export const REGION_BLOCKED_CODE = "region_blocked"

const NOT_BLOCKED: RegionStatus = {
  countryCode: "",
  regionNotice: null,
  blocked: false,
}

/** True when the backend refused the request because of the caller's region. */
export function isRegionBlockedError(error: unknown): boolean {
  if (
    error instanceof ProblemDetailError &&
    error.problem.type === REGION_BLOCKED_TYPE
  ) {
    return true
  }
  return getErrorCode(error) === REGION_BLOCKED_CODE
}

/**
 * The backend's own answer about this caller's region, or null when it gave
 * none (outage, timeout, a 401 from a backend that predates the signed-out
 * route). Works signed out: the sign-in screen asks before an account exists,
 * so a person in a blocked region is told why instead of seeing a provider's
 * opaque error (backend#1702). Callers that cache must cache only non-null.
 */
export async function fetchRegionAnswer(): Promise<RegionStatus | null> {
  const result = await fetchDittoAPI(
    "/api/v4/region/status",
    RegionStatusSchema
  )
  if (result.err) {
    if (isRegionBlockedError(result.err)) {
      const problem: Record<string, unknown> =
        result.err instanceof ProblemDetailError ? result.err.problem : {}
      return {
        countryCode: typeof problem.country === "string" ? problem.country : "",
        regionNotice: null,
        blocked: true,
      }
    }
    return null
  }
  return result.ok ?? null
}

/**
 * Like fetchRegionAnswer, but no answer reads as "not blocked", so an outage
 * never locks anyone out.
 */
export async function fetchRegionStatus(): Promise<RegionStatus> {
  return (await fetchRegionAnswer()) ?? NOT_BLOCKED
}
