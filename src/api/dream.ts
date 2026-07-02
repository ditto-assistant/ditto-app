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
  /** Pending merge/prune suggestions awaiting review in Dream Review. */
  pendingProposals: z.number().default(0),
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
 * POST to start an on-demand dream. The dream PROPOSES merges/prunes for review
 * (nothing is applied) and runs asynchronously, so new suggestions appear in
 * Dream Review shortly after. Returns the post-start status (the interval gate
 * now blocks until the next window). Rejects with a 429-bearing error when rate
 * limited.
 */
export function invokeDream(): Promise<Result<InvokeDreamResponse>> {
  return fetchDittoAPI(
    (userId) => `/api/v4/users/${userId}/kg/subjects/dream`,
    InvokeDreamResponseSchema,
    { method: "POST", body: {} }
  )
}

// --- Dream Review: propose-then-approve queue ---

const DreamSubjectSchema = z.object({
  id: z.string(),
  text: z.string(),
  description: z.string().optional().default(""),
})
export type DreamReviewSubject = z.infer<typeof DreamSubjectSchema>

/** A proposed merge: fold `sources` into `target`. */
const MergeProposalSchema = z.object({
  id: z.string(),
  reason: z.string().optional().default(""),
  createdAt: z.string(),
  target: DreamSubjectSchema,
  sources: z.array(DreamSubjectSchema).default([]),
})
export type MergeProposal = z.infer<typeof MergeProposalSchema>

/** A proposed prune: quarantine `subject`. */
const PruneProposalSchema = z.object({
  id: z.string(),
  reason: z.string().optional().default(""),
  createdAt: z.string(),
  subject: DreamSubjectSchema,
})
export type PruneProposal = z.infer<typeof PruneProposalSchema>

const DreamProposalsResponseSchema = z.object({
  merges: z.array(MergeProposalSchema).default([]),
  prunes: z.array(PruneProposalSchema).default([]),
  total: z.number().default(0),
})
export type DreamProposals = z.infer<typeof DreamProposalsResponseSchema>

const ProposalActionResponseSchema = z.object({
  success: z.boolean(),
  message: z.string(),
})
export type ProposalActionResponse = z.infer<
  typeof ProposalActionResponseSchema
>

/**
 * GET a page of the pending Dream Review queue (proposed merges + prunes). The
 * backend caps `limit` at 100 and returns `total` as the overall pending count
 * across all pages; omit both for its default page.
 */
export function getDreamProposals(
  opts: {
    limit?: number
    offset?: number
  } = {}
): Promise<Result<DreamProposals>> {
  const params = new URLSearchParams()
  if (opts.limit != null) params.set("limit", String(opts.limit))
  if (opts.offset != null) params.set("offset", String(opts.offset))
  const qs = params.toString()
  return fetchDittoAPI(
    (userId) =>
      `/api/v4/users/${userId}/kg/subjects/dream/proposals${qs ? `?${qs}` : ""}`,
    DreamProposalsResponseSchema
  )
}

/** Confirm a suggestion — applies the merge/quarantine, then resolves it. */
export function confirmDreamProposal(
  proposalId: string,
  signal?: AbortSignal
): Promise<Result<ProposalActionResponse>> {
  return fetchDittoAPI(
    (userId) =>
      `/api/v4/users/${userId}/kg/subjects/dream/proposals/${proposalId}/confirm`,
    ProposalActionResponseSchema,
    { method: "POST", body: {}, signal }
  )
}

/** Dismiss a suggestion — rejects it; it won't be suggested again. */
export function dismissDreamProposal(
  proposalId: string,
  signal?: AbortSignal
): Promise<Result<ProposalActionResponse>> {
  return fetchDittoAPI(
    (userId) =>
      `/api/v4/users/${userId}/kg/subjects/dream/proposals/${proposalId}/dismiss`,
    ProposalActionResponseSchema,
    { method: "POST", body: {}, signal }
  )
}

// --- Dreams log: current + past dream runs ---

const DreamRunSchema = z.object({
  id: z.string(),
  source: z.enum(["manual", "sweep"]).catch("manual"),
  status: z.enum(["running", "completed", "failed"]).catch("completed"),
  mergeProposed: z.number().default(0),
  pruneProposed: z.number().default(0),
  /** Suggestions from this run still awaiting review. */
  pending: z.number().default(0),
  startedAt: z.string(),
  finishedAt: z.string().optional(),
})
export type DreamRun = z.infer<typeof DreamRunSchema>

const DreamRunsResponseSchema = z.object({
  runs: z.array(DreamRunSchema).default([]),
})
export type DreamRuns = z.infer<typeof DreamRunsResponseSchema>

/** One suggestion a run produced, with its current outcome. */
const DreamRunProposalSchema = z.object({
  id: z.string(),
  kind: z.enum(["merge", "prune"]).catch("merge"),
  status: z.enum(["pending", "confirmed", "dismissed"]).catch("pending"),
  reason: z.string().optional().default(""),
  targetText: z.string().default(""),
  sourceCount: z.number().default(0),
})
export type DreamRunProposal = z.infer<typeof DreamRunProposalSchema>

const DreamRunProposalsResponseSchema = z.object({
  proposals: z.array(DreamRunProposalSchema).default([]),
})
export type DreamRunProposals = z.infer<typeof DreamRunProposalsResponseSchema>

/**
 * GET a page of the user's dreams (current + past), newest first. The backend
 * caps `limit` at 100; omit both for its default page.
 */
export function getDreamRuns(
  opts: {
    limit?: number
    offset?: number
  } = {}
): Promise<Result<DreamRuns>> {
  const params = new URLSearchParams()
  if (opts.limit != null) params.set("limit", String(opts.limit))
  if (opts.offset != null) params.set("offset", String(opts.offset))
  const qs = params.toString()
  return fetchDittoAPI(
    (userId) =>
      `/api/v4/users/${userId}/kg/subjects/dream/runs${qs ? `?${qs}` : ""}`,
    DreamRunsResponseSchema
  )
}

/** GET one dream's suggestions and their outcomes. */
export function getDreamRunProposals(
  runId: string
): Promise<Result<DreamRunProposals>> {
  return fetchDittoAPI(
    (userId) =>
      `/api/v4/users/${userId}/kg/subjects/dream/runs/${runId}/proposals`,
    DreamRunProposalsResponseSchema
  )
}
