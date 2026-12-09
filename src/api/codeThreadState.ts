import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

export const PullRequestCISummarySchema = z.object({
  total: z.number().int().default(0),
  passed: z.number().int().default(0),
  failed: z.number().int().default(0),
  pending: z.number().int().default(0),
  neutral: z.number().int().default(0),
  incomplete: z.boolean().optional(),
})
export type PullRequestCISummary = z.infer<typeof PullRequestCISummarySchema>

export const PullRequestReviewSummarySchema = z.object({
  approved: z.number().int().default(0),
  changesRequested: z.number().int().default(0),
  commented: z.number().int().default(0),
  incomplete: z.boolean().optional(),
})
export type PullRequestReviewSummary = z.infer<
  typeof PullRequestReviewSummarySchema
>

export const TrackedPullRequestSchema = z.object({
  repository: z.string(),
  number: z.number().int().positive(),
  url: z.string(),
  title: z.string().optional().default(""),
  state: z
    .enum(["open", "draft", "merged", "closed", "unknown"])
    .catch("unknown"),
  isDraft: z.boolean().default(false),
  headSha: z.string().optional().default(""),
  reviewStatus: z
    .enum(["approved", "changes_requested", "commented", "none"])
    .catch("none"),
  ciStatus: z
    .enum(["success", "failure", "pending", "neutral", "unknown"])
    .catch("unknown"),
  ciSummary: PullRequestCISummarySchema.optional().default({
    total: 0,
    passed: 0,
    failed: 0,
    pending: 0,
    neutral: 0,
  }),
  reviewSummary: PullRequestReviewSummarySchema.optional().default({
    approved: 0,
    changesRequested: 0,
    commented: 0,
  }),
  source: z.string().optional().default("auto"),
  syncedAt: z.string().nullable().optional(),
  syncError: z.string().optional().default(""),
  jobId: z.string().nullable().optional(),
})
export type TrackedPullRequest = z.infer<typeof TrackedPullRequestSchema>

export const CodeThreadStateSchema = z.object({
  threadId: z.string(),
  status: z.string().default("active"),
  settled: z.boolean().default(false),
  settledAt: z.string().nullable().optional(),
  updatedAt: z.string().optional(),
  activeJobId: z.string().optional().default(""),
  activeJobStatus: z.string().optional().default(""),
  latestJobId: z.string().optional().default(""),
  latestJobStatus: z.string().optional().default(""),
  pullRequests: z
    .array(TrackedPullRequestSchema)
    .nullable()
    .optional()
    .transform((v) => v ?? []),
})
export type CodeThreadState = z.infer<typeof CodeThreadStateSchema>

export const CodeThreadPullRequestsResponseSchema = z.object({
  threadId: z.string(),
  pullRequests: z
    .array(TrackedPullRequestSchema)
    .nullable()
    .optional()
    .transform((v) => v ?? []),
})
export type CodeThreadPullRequestsResponse = z.infer<
  typeof CodeThreadPullRequestsResponseSchema
>

function threadQuery(kg?: string, extra?: Record<string, string>): string {
  const params = new URLSearchParams()
  if (kg) params.set("kg", kg)
  if (extra) {
    for (const [k, v] of Object.entries(extra)) {
      if (v) params.set(k, v)
    }
  }
  const qs = params.toString()
  return qs ? `?${qs}` : ""
}

export function codeThreadStateUrl(threadId: string, kg?: string): string {
  return `/api/v5/threads/${encodeURIComponent(threadId)}/code-state${threadQuery(kg)}`
}

export async function getCodeThreadState(
  threadId: string,
  kg?: string
): Promise<CodeThreadState> {
  return fetchDittoAPIOrThrow(
    codeThreadStateUrl(threadId, kg),
    CodeThreadStateSchema
  )
}

export async function settleCodeThread(
  threadId: string,
  kg?: string
): Promise<CodeThreadState> {
  return fetchDittoAPIOrThrow(
    `/api/v5/threads/${encodeURIComponent(threadId)}/settle${threadQuery(kg)}`,
    CodeThreadStateSchema,
    { method: "POST", body: {} }
  )
}

export async function unsettleCodeThread(
  threadId: string,
  kg?: string
): Promise<CodeThreadState> {
  return fetchDittoAPIOrThrow(
    `/api/v5/threads/${encodeURIComponent(threadId)}/unsettle${threadQuery(kg)}`,
    CodeThreadStateSchema,
    { method: "POST", body: {} }
  )
}

export async function listCodeThreadPullRequests(
  threadId: string,
  options?: { kg?: string; refresh?: boolean }
): Promise<CodeThreadPullRequestsResponse> {
  const qs = threadQuery(
    options?.kg,
    options?.refresh ? { refresh: "true" } : undefined
  )
  return fetchDittoAPIOrThrow(
    `/api/v5/threads/${encodeURIComponent(threadId)}/pull-requests${qs}`,
    CodeThreadPullRequestsResponseSchema
  )
}

export async function linkCodeThreadPullRequest(
  threadId: string,
  input: { url?: string; repository?: string; number?: number; text?: string },
  kg?: string
): Promise<TrackedPullRequest | CodeThreadPullRequestsResponse> {
  return fetchDittoAPIOrThrow(
    `/api/v5/threads/${encodeURIComponent(threadId)}/pull-requests${threadQuery(kg)}`,
    z.union([CodeThreadPullRequestsResponseSchema, TrackedPullRequestSchema]),
    { method: "POST", body: input }
  )
}

export async function unlinkCodeThreadPullRequest(
  threadId: string,
  owner: string,
  repo: string,
  number: number,
  kg?: string
): Promise<void> {
  await fetchDittoAPIOrThrow(
    `/api/v5/threads/${encodeURIComponent(threadId)}/pull-requests/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${number}${threadQuery(kg)}`,
    z.object({ unlinked: z.boolean().optional() }).passthrough(),
    { method: "DELETE" }
  )
}

export type PRBadgeTone = "success" | "destructive" | "secondary" | "outline"

export function formatPRStateBadge(pr: TrackedPullRequest): {
  label: string
  tone: PRBadgeTone
} {
  if (pr.isDraft || pr.state === "draft") {
    return { label: "Draft", tone: "secondary" }
  }
  switch (pr.state) {
    case "merged":
      return { label: "Merged", tone: "success" }
    case "closed":
      return { label: "Closed", tone: "destructive" }
    case "open":
      return { label: "Open", tone: "outline" }
    default:
      return { label: "PR", tone: "outline" }
  }
}

export function formatPRReviewLabel(
  status: TrackedPullRequest["reviewStatus"]
): string {
  switch (status) {
    case "approved":
      return "Approved"
    case "changes_requested":
      return "Changes requested"
    case "commented":
      return "Commented"
    default:
      return ""
  }
}

export function formatPRCILabel(
  status: TrackedPullRequest["ciStatus"]
): string {
  switch (status) {
    case "success":
      return "CI passing"
    case "failure":
      return "CI failing"
    case "pending":
      return "CI running"
    case "neutral":
      return "CI neutral"
    default:
      return ""
  }
}
