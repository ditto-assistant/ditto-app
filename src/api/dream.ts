import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

// Memory "dream": an on-demand run of the prune + merge maintenance pass over the
// user's knowledge graph (consolidate duplicate subjects, quarantine noise). The
// backend rate limits it on two gates that must both pass — a minimum interval
// since the last dream AND a minimum number of new subjects since then — so the
// status endpoint returns enough to render availability and a cooldown.

/** Machine-readable outcome of the dream rate-limit check. */
export type DreamReason =
  | "eligible"
  | "rate_limited_interval"
  | "insufficient_new_subjects"

export const DreamStatusSchema = z.object({
  /** Whether a dream may be started right now. */
  eligible: z.boolean(),
  /** Why eligible / not. */
  reason: z
    .enum(["eligible", "rate_limited_interval", "insufficient_new_subjects"])
    .catch("eligible"),
  /** New (non-pruned) subjects since the last dream. */
  newSubjects: z.number().default(0),
  /** Threshold the new-subject gate enforces. */
  requiredNewSubjects: z.number().default(0),
  /** Configured spacing between dreams, in seconds. */
  minIntervalSeconds: z.number().default(0),
  /** ISO timestamp of the user's last dream (absent if never). */
  lastDreamAt: z.string().optional(),
  /** ISO timestamp when the interval gate clears (absent unless interval-limited). */
  nextEligibleAt: z.string().optional(),
})

export type DreamStatus = z.infer<typeof DreamStatusSchema>

const InvokeDreamResponseSchema = z.object({
  success: z.boolean(),
  message: z.string(),
  status: DreamStatusSchema,
})

export type InvokeDreamResponse = z.infer<typeof InvokeDreamResponseSchema>

/** GET the dream rate-limit / availability status for the current user. */
export function getDreamStatus(): Promise<Result<DreamStatus>> {
  return fetchDittoAPI(
    (userId) => `/api/v4/users/${userId}/kg/subjects/dream/status`,
    DreamStatusSchema
  )
}

/**
 * POST to start an on-demand dream. Returns the post-start status (the interval
 * gate now blocks until the next window). Rejects with a 429-bearing error when
 * rate limited.
 */
export function invokeDream(): Promise<Result<InvokeDreamResponse>> {
  return fetchDittoAPI(
    (userId) => `/api/v4/users/${userId}/kg/subjects/dream`,
    InvokeDreamResponseSchema,
    { method: "POST", body: {} }
  )
}
