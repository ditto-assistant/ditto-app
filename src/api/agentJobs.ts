import { z } from "zod"
import { AgentArtifactSchema } from "@/api/agentArtifacts"
import type { PromptContextMention } from "@/api/LLM"
import { getAPIBaseURL } from "@/lib/apiBase"
import { fetchWithDittoHeadersForUser } from "@/lib/fetch"
import {
  fetchDittoAPIOrThrow,
  parseDittoErrorResponse,
} from "@/lib/fetchDittoAPI"
import { AuthRequiredError, DittoHTTPError } from "@/types/errors"

// --- Schemas ---

export const AgentJobStatusSchema = z.enum([
  "awaiting_approval",
  "pending",
  "running",
  "completed",
  "failed",
  "cancelled",
])
export type AgentJobStatus = z.infer<typeof AgentJobStatusSchema>

export const JobPublishLiveItemSchema = z.object({
  targetKind: z.string(),
  hostname: z.string().optional(),
  url: z.string(),
  bundleId: z.string().optional(),
  artifactId: z.string().optional(),
  shareId: z.string().optional(),
  fileCount: z.number().optional(),
})
export type JobPublishLiveItem = z.infer<typeof JobPublishLiveItemSchema>

export const JobPublishStagedItemSchema = z.object({
  bundleId: z.string(),
  projectDir: z.string(),
  title: z.string().optional(),
  entrypoint: z.string(),
  fileCount: z.number(),
  totalBytes: z.number(),
  status: z.string(),
})
export type JobPublishStagedItem = z.infer<typeof JobPublishStagedItemSchema>

export const JobPublishPendingItemSchema = z.object({
  approvalId: z.string(),
  toolName: z.string(),
  status: z.string(),
  summary: z.string().optional(),
  hostname: z.string().optional(),
  subdomain: z.string().optional(),
  createdAt: z.string(),
})
export type JobPublishPendingItem = z.infer<typeof JobPublishPendingItemSchema>

export const JobPublishSummarySchema = z.object({
  state: z.enum(["live", "pending_approval", "staged", "partial", "none"]),
  summary: z.string(),
  live: z
    .array(JobPublishLiveItemSchema)
    .nullish()
    .transform((v) => v ?? []),
  staged: z
    .array(JobPublishStagedItemSchema)
    .nullish()
    .transform((v) => v ?? []),
  pendingApprovals: z
    .array(JobPublishPendingItemSchema)
    .nullish()
    .transform((v) => v ?? []),
  rejectedCount: z.number().optional(),
  failedCount: z.number().optional(),
})
export type JobPublishSummary = z.infer<typeof JobPublishSummarySchema>

export const AgentJobSchema = z.object({
  id: z.string(),
  userId: z.string(),
  // Agent/session workspace that requested the task and owns its outputs.
  agentId: z.string().optional(),
  // Persisted canonical execution scope. Personal Main is the explicit empty
  // string sentinel; company/group jobs carry their exact non-empty KG.
  kgId: z.string(),
  workspaceId: z.string(),
  status: AgentJobStatusSchema,
  prompt: z.string(),
  // Specialized jobs reuse Agent Tasks history/approval/artifact chrome but do
  // not expose Ditto Code's terminal controls. Missing means legacy "agent".
  executionKind: z.enum(["agent", "docx"]).optional(),
  // Short flash-lite-generated title for the task header; absent/"" until generated.
  title: z.string().optional(),
  model: z.string(),
  billingMode: z.string(),
  // Execution harness (#1962): 'ditto-code' (default) | 'claude-code' | 'codex' | 'cursor'.
  harness: z.string().nullable().optional(),
  timeoutSeconds: z.number(),
  tools: z
    .array(z.string())
    .nullable()
    .transform((v) => v ?? []),
  repoUrl: z.string().nullable().optional(),
  // Every repository the task works in (multi-repository tasks), and the
  // project it belongs to. Absent on backends that predate them.
  repoUrls: z.array(z.string()).nullish(),
  projectId: z.string().nullish(),
  workflowId: z.string().nullish(),
  subjobLabel: z.string().nullish(),
  workflowSource: z
    .object({
      recipeId: z.string(),
      recipeName: z.string(),
      runId: z.string(),
      stepId: z.string(),
      stepName: z.string(),
    })
    .nullish(),
  // A Router code task is a chat thread: its transcript is recorded into this
  // thread (owned by the space's Ditto Code endpoint agent, `agentId`), and
  // follow-ups continue it. Absent for tasks that predate Router code tasks.
  threadId: z.string().nullish(),
  sessionId: z.string().nullish(),
  parentJobId: z.string().nullish(),
  output: z.string().nullable().optional(),
  errorMessage: z.string().nullable().optional(),
  errorCode: z.string().nullable().optional(),
  modelCalls: z.number(),
  inputTokens: z.number(),
  outputTokens: z.number(),
  totalTokens: z.number(),
  estimatedCostMillicents: z.number(),
  runtimeSeconds: z.number(),
  recovery: z
    .object({
      savedAt: z.string().optional(),
      sessionReady: z.boolean().optional(),
      errorAt: z.string().optional(),
    })
    .passthrough()
    .nullish(),
  canResume: z.boolean().optional(),
  recoveryIssue: z.string().optional(),
  taskUsage: z
    .object({
      modelCalls: z.number(),
      inputTokens: z.number(),
      outputTokens: z.number(),
      billedDittoTokens: z.number(),
      runtimeSeconds: z.number(),
      usageUnknown: z.boolean(),
    })
    .optional(),
  // Bounded auto-relaunch budget. attempt starts at 1; attempt > 1 means the
  // reconciler retried a startup failure. Optional/defaulted so older API
  // responses (pre-durability) still parse.
  attempt: z
    .number()
    .nullable()
    .optional()
    .transform((v) => v ?? 1),
  maxAttempts: z
    .number()
    .nullable()
    .optional()
    .transform((v) => v ?? 1),
  workspaceArchiveUrl: z.string().nullable().optional(),
  // Cloud Run execution status (PENDING/RUNNING/SUCCEEDED/FAILED). Drives the
  // "provisioning compute" step of the startup stepper during the cold-start
  // window before the runner emits its own startup_phase events.
  cloudRunStatus: z.string().nullable().optional(),
  createdAt: z.string(),
  startedAt: z.string().nullable().optional(),
  // Stamped when the agent emits its first work event — i.e. it has actually
  // booted and started producing output. Used to gate the steer/ask input so a
  // message can't be sent (and lost) before the agent's event store exists.
  firstEventAt: z.string().nullable().optional(),
  completedAt: z.string().nullable().optional(),
  updatedAt: z.string(),
  publishSummary: JobPublishSummarySchema.nullish(),
})
export type AgentJob = z.infer<typeof AgentJobSchema>

export const DocxEditProposalSchema = z.object({
  kind: z.literal("job_approval_proposal"),
  executionKind: z.literal("docx"),
  status: z.literal("awaiting_approval"),
  jobId: z.string(),
  workspaceId: z.string(),
  prompt: z.string(),
  model: z.string(),
  billingMode: z.string(),
  timeoutSeconds: z.number(),
  createdAt: z.string(),
  sourceArtifactId: z.string(),
  sourcePath: z.string(),
  baseRevision: z.number().int().positive(),
  kgID: z.string(),
})
export type DocxEditProposal = z.infer<typeof DocxEditProposalSchema>

export const AgentJobScopeSchema = z.object({
  jobId: z.string(),
  kgID: z.string(),
})
export type AgentJobScope = z.infer<typeof AgentJobScopeSchema>

export interface CreateDocxEditProposalInput {
  prompt: string
  agentId: string
  jobId?: string
  title?: string
  artifactId: string
  path: string
  baseRevision: number
  kgID: string
  audience?: string
  stylePreset?: string
}

export const AgentJobListResponseSchema = z.object({
  jobs: z
    .array(AgentJobSchema)
    .nullable()
    .transform((v) => v ?? []),
  total: z.number(),
})
export type AgentJobListResponse = z.infer<typeof AgentJobListResponseSchema>

export const AgentJobEventSchema = z.object({
  id: z.number(),
  jobId: z.string(),
  eventType: z.string(),
  payload: z.record(z.string(), z.unknown()),
  createdAt: z.string(),
})
export type AgentJobEvent = z.infer<typeof AgentJobEventSchema>

export const AgentJobEventsResponseSchema = z.object({
  events: z
    .array(AgentJobEventSchema)
    .nullable()
    .transform((v) => v ?? []),
})
export type AgentJobEventsResponse = z.infer<
  typeof AgentJobEventsResponseSchema
>

// One row of the run's file manifest: every file a run produced and what
// happened to it. `persisted` files also appear in `artifacts`; the others
// (skipped_*, repo_placeholder, failed) are listed here with a reason so the
// run's full output is accountable even when a file wasn't saved as an artifact.
export const AgentJobArtifactManifestEntrySchema = z.object({
  sourcePath: z.string(),
  disposition: z.string(),
  artifactPath: z.string().optional().default(""),
  artifactId: z.string().optional().default(""),
  reason: z.string().optional().default(""),
  sizeBytes: z.number().optional().nullable(),
})
export type AgentJobArtifactManifestEntry = z.infer<
  typeof AgentJobArtifactManifestEntrySchema
>

export const AgentJobArtifactsResponseSchema = z.object({
  artifacts: z
    .array(AgentArtifactSchema)
    .nullable()
    .transform((v) => v ?? []),
  total: z.number(),
  limit: z.number().optional().default(0),
  offset: z.number().optional().default(0),
  truncated: z.boolean().optional().default(false),
  manifest: z
    .array(AgentJobArtifactManifestEntrySchema)
    .nullable()
    .optional()
    .transform((v) => v ?? []),
  manifestTotal: z.number().optional().default(0),
  manifestLimit: z.number().optional().default(0),
  manifestOffset: z.number().optional().default(0),
  manifestTruncated: z.boolean().optional().default(false),
})
export type AgentJobArtifactsResponse = z.infer<
  typeof AgentJobArtifactsResponseSchema
>

/** Pagination params for one page of a run's artifacts + manifest. */
export interface AgentJobArtifactsPageParams {
  limit?: number
  offset?: number
  manifestLimit?: number
  manifestOffset?: number
}

// --- API Functions ---

export async function listAgentJobs(
  userId: string,
  options?: { status?: string; limit?: number; offset?: number; kg?: string }
): Promise<AgentJobListResponse> {
  const params = new URLSearchParams()
  if (options?.status) params.set("status", options.status)
  if (options?.limit) params.set("limit", String(options.limit))
  if (options?.offset) params.set("offset", String(options.offset))
  // The active knowledge graph ("" = main). Scopes the list to that workspace
  // and, for a subscribed/shared graph, lets the server read the OWNER's jobs.
  if (options?.kg) params.set("kg", options.kg)
  const qs = params.toString()
  const url = `/api/v2/users/${encodeURIComponent(userId)}/agent/jobs${qs ? `?${qs}` : ""}`
  return fetchDittoAPIOrThrow(url, AgentJobListResponseSchema)
}

export async function getAgentJob(
  userId: string,
  jobId: string,
  kg?: string
): Promise<AgentJob> {
  const qs = kg ? `?kg=${encodeURIComponent(kg)}` : ""
  return fetchDittoAPIOrThrow(
    `/api/v2/users/${encodeURIComponent(userId)}/agent/jobs/${encodeURIComponent(jobId)}${qs}`,
    AgentJobSchema
  )
}

export interface CreateAgentJobPayload {
  prompt: string
  billingMode?: "ditto_tokens" | "byok_openrouter"
  model?: string
  tools?: string[]
  timeout?: number
  repoUrl?: string
  // Every repository the task works in (Code mode's workspace). Backends that
  // predate multi-repo tasks read only repoUrl and the prompt.
  repoUrls?: string[]
  // The project the task belongs to; the backend resolves one from the
  // repositories when this is omitted.
  projectId?: string
  // Continue an existing Router code task on its thread.
  threadId?: string
  // Structured @mentions, the same wire shape a chat message carries.
  contextMentions?: PromptContextMention[]
  // Execution harness (#1962); omitted = user default → ditto-code.
  harness?: string
  // The active knowledge graph to run in ("" / omitted = main). The server
  // gates a non-empty graph by write access and tags the job + its artifacts.
  kgID?: string
}

/**
 * createAgentJob fires a job immediately via the direct REST entry point
 * (POST /api/v2/users/{user_id}/agent/jobs). Unlike the chat path, the
 * direct path is explicit user intent so it skips the approval gate and
 * dispatches Ditto Code right away. Used by the New Agent modal.
 */
export async function createAgentJob(
  userId: string,
  payload: CreateAgentJobPayload,
  options: { timeoutMs?: number } = {}
): Promise<AgentJob> {
  return fetchDittoAPIOrThrow(
    `/api/v2/users/${encodeURIComponent(userId)}/agent/jobs`,
    AgentJobSchema,
    {
      method: "POST",
      body: payload,
      // AbortSignal.timeout is missing from older WebViews; there the start
      // stays unbounded rather than failing before it is sent.
      signal:
        options.timeoutMs === undefined ||
        typeof AbortSignal.timeout !== "function"
          ? undefined
          : AbortSignal.timeout(options.timeoutMs),
    }
  )
}

/**
 * How long a start waits for the server's answer. The backend answers within
 * about 20 seconds with the job, even while it is still handing the run off
 * (backend#2929); a request still open well past that is stuck in transit,
 * and the task may already exist.
 */
export const AGENT_JOB_START_TIMEOUT_MS = 45_000

/**
 * The start request timed out. The task may have been created, so the caller
 * points at the task list rather than offering to start it again.
 */
export function isAgentJobStartTimeout(error: unknown): boolean {
  // By name: AbortSignal.timeout's DOMException may come from another realm.
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { name?: unknown }).name === "TimeoutError"
  )
}

export async function deleteAgentJob(
  userId: string,
  jobId: string
): Promise<void> {
  await fetchDittoAPIOrThrow(
    `/api/v2/users/${encodeURIComponent(userId)}/agent/jobs/${encodeURIComponent(jobId)}`,
    z.any(),
    { method: "DELETE" }
  )
}

export async function cancelAgentJob(
  userId: string,
  jobId: string
): Promise<void> {
  await fetchDittoAPIOrThrow(
    `/api/v2/users/${encodeURIComponent(userId)}/agent/jobs/${encodeURIComponent(jobId)}/cancel`,
    z.object({ status: z.string() }),
    { method: "POST" }
  )
}

/**
 * sendAgentJobMessage sends a message to a running Ditto Code agent.
 * kind "steer" (default) redirects the work; "ask" is answered inline as a
 * question without derailing the task.
 */
export async function sendAgentJobMessage(
  userId: string,
  jobId: string,
  message: string,
  kind: "steer" | "ask" = "steer"
): Promise<void> {
  await fetchDittoAPIOrThrow(
    `/api/v2/users/${encodeURIComponent(userId)}/agent/jobs/${encodeURIComponent(jobId)}/message`,
    z.object({ status: z.string() }),
    { method: "POST", body: { message, kind } }
  )
}

/** pauseAgentJob halts the running agent's loop (the timeout keeps ticking). */
export async function pauseAgentJob(
  userId: string,
  jobId: string
): Promise<void> {
  await fetchDittoAPIOrThrow(
    `/api/v2/users/${encodeURIComponent(userId)}/agent/jobs/${encodeURIComponent(jobId)}/pause`,
    z.object({ status: z.string() }),
    { method: "POST" }
  )
}

/** Resume an interrupted Code task from its durable session. */
export async function resumeCodeTask(
  userId: string,
  jobId: string,
  kg?: string
): Promise<AgentJob> {
  return fetchDittoAPIOrThrow(
    `/api/v2/users/${encodeURIComponent(userId)}/agent/jobs/${encodeURIComponent(jobId)}/resume${kg ? `?kg=${encodeURIComponent(kg)}` : ""}`,
    AgentJobSchema,
    { method: "POST" }
  )
}

/** Download the authenticated recovery archive, including interrupted work. */
export async function downloadTaskRecovery(job: AgentJob): Promise<Blob> {
  const { getAuth } = await import("firebase/auth")
  const user = getAuth().currentUser
  if (!user) throw new AuthRequiredError()
  if (!job.workspaceArchiveUrl)
    throw new DittoHTTPError(404, "Saved work is unavailable.")
  const response = await fetchWithDittoHeadersForUser(
    user,
    `${getAPIBaseURL()}/api/v2/users/${encodeURIComponent(user.uid)}/agent/jobs/${encodeURIComponent(job.id)}/workspace/download${job.kgId ? `?kg=${encodeURIComponent(job.kgId)}` : ""}`
  )
  if (!response.ok)
    throw parseDittoErrorResponse(response, await response.text())
  return response.blob()
}

export const ApproveAgentJobResponseSchema = z.object({
  jobId: z.string(),
  status: AgentJobStatusSchema,
  projectAction: z.string().nullable().optional(),
  projectType: z.string().nullable().optional(),
  projectName: z.string().nullable().optional(),
  projectFolder: z.string().nullable().optional(),
})
export type ApproveAgentJobResponse = z.infer<
  typeof ApproveAgentJobResponseSchema
>

/**
 * approveAgentJob transitions a job that the chatv2 execute_agent_job tool
 * left in `awaiting_approval` to `pending` and dispatches it to Cloud Run.
 *
 * The approve endpoint is intentionally NOT an LLM tool on the backend —
 * committing balance to a real coding-harness run is a user-driven click.
 */
export async function approveAgentJob(
  userId: string,
  jobId: string,
  harness?: string
): Promise<ApproveAgentJobResponse> {
  return fetchDittoAPIOrThrow(
    `/api/v2/users/${encodeURIComponent(userId)}/agent/jobs/${encodeURIComponent(jobId)}/approve`,
    ApproveAgentJobResponseSchema,
    { method: "POST", body: harness ? { harness } : undefined }
  )
}

export interface FollowUpAgentJobPayload {
  prompt: string
  model?: string
  billingMode?: string
  harness?: string
  repoUrls?: string[]
  timeout?: number
  publish?: boolean
  deploy?: boolean
}

export const FollowUpApprovalProposalSchema = z.object({
  kind: z.literal("job_approval_proposal"),
  status: z.string(),
  requiresApproval: z.boolean().default(true),
  approvalReason: z.string().optional(),
  requiresPublishApproval: z.boolean().optional(),
  jobId: z.string(),
  parentJobId: z.string().optional(),
  workspaceId: z.string().optional(),
  projectFolder: z.string().optional(),
  threadId: z.string().optional(),
  prompt: z.string(),
  model: z.string().optional(),
  billingMode: z.string().optional(),
  harness: z.string().optional(),
  timeoutSeconds: z.number().optional(),
  kgID: z.string().optional(),
  createdAt: z.string().optional(),
})
export type FollowUpApprovalProposal = z.infer<
  typeof FollowUpApprovalProposalSchema
>

export type FollowUpAgentJobResult =
  | { kind: "approval_required"; proposal: FollowUpApprovalProposal }
  | { kind: "dispatched"; job: AgentJob }

/**
 * followUpAgentJob continues an existing Ditto Code job in its preserved
 * workspace. Returns an approval proposal (HTTP 202) when explicit approval is
 * required (publish/deploy or collaborator follow-up) or the dispatched child
 * job (HTTP 201). Rejects with HTTP 409 (agent_job_running) if a job is still
 * active in the workspace or thread.
 */
export async function followUpAgentJob(
  userId: string,
  jobId: string,
  payload: FollowUpAgentJobPayload,
  kg?: string
): Promise<FollowUpAgentJobResult> {
  const qs = kg ? `?kg=${encodeURIComponent(kg)}` : ""
  const raw = await fetchDittoAPIOrThrow(
    `/api/v2/users/${encodeURIComponent(userId)}/agent/jobs/${encodeURIComponent(jobId)}/followup${qs}`,
    z.union([FollowUpApprovalProposalSchema, AgentJobSchema]),
    { method: "POST", body: payload }
  )
  if ("kind" in raw) {
    return { kind: "approval_required", proposal: raw }
  }
  return { kind: "dispatched", job: raw }
}

/** Hard-routed DOCX edit proposal. This endpoint can only plan DOCX Studio. */
export async function createDocxEditProposal(
  userId: string,
  input: CreateDocxEditProposalInput
): Promise<DocxEditProposal> {
  return fetchDittoAPIOrThrow(
    `/api/v2/users/${encodeURIComponent(userId)}/agent/docx/proposals`,
    DocxEditProposalSchema,
    { method: "POST", body: input }
  )
}

/** Resolve a persisted job's canonical KG without guessing from active UI. */
export async function getAgentJobScope(userId: string, jobId: string) {
  return fetchDittoAPIOrThrow(
    `/api/v2/users/${encodeURIComponent(userId)}/agent/jobs/${encodeURIComponent(jobId)}/scope`,
    AgentJobScopeSchema
  )
}

export async function listAgentJobEvents(
  userId: string,
  jobId: string,
  since = 0,
  kgID = ""
): Promise<AgentJobEventsResponse> {
  const params = new URLSearchParams()
  if (since > 0) params.set("since", String(since))
  if (kgID) params.set("kg", kgID)
  const qs = params.toString()
  return fetchDittoAPIOrThrow(
    `/api/v2/users/${encodeURIComponent(userId)}/agent/jobs/${encodeURIComponent(jobId)}/events${qs ? `?${qs}` : ""}`,
    AgentJobEventsResponseSchema
  )
}

/**
 * Fetch everything a run produced: the persisted artifacts plus the full file
 * manifest (including files that were skipped or failed, with a reason). This is
 * the canonical "view all artifacts from this DittoCode run" surface.
 */
export async function getAgentJobArtifacts(
  userId: string,
  jobId: string,
  params: AgentJobArtifactsPageParams = {},
  kg?: string
): Promise<AgentJobArtifactsResponse> {
  const qs = new URLSearchParams()
  if (params.limit != null) qs.set("limit", String(params.limit))
  if (params.offset != null) qs.set("offset", String(params.offset))
  if (params.manifestLimit != null)
    qs.set("manifestLimit", String(params.manifestLimit))
  if (params.manifestOffset != null)
    qs.set("manifestOffset", String(params.manifestOffset))
  // The active knowledge graph ("" = main). Scopes the read to that workspace
  // so a subscribed/shared graph reads the OWNER's run artifacts (read-only).
  // URLSearchParams.set already percent-encodes the value.
  if (kg) qs.set("kg", kg)
  const q = qs.toString()
  return fetchDittoAPIOrThrow(
    `/api/v2/users/${encodeURIComponent(userId)}/agent/jobs/${encodeURIComponent(jobId)}/artifacts${q ? `?${q}` : ""}`,
    AgentJobArtifactsResponseSchema
  )
}

export async function deleteAgentApp(
  userId: string,
  serviceName: string
): Promise<void> {
  const { getAuth } = await import("firebase/auth")
  const user = getAuth().currentUser
  if (!user) return
  await fetchWithDittoHeadersForUser(
    user,
    `${getAPIBaseURL()}/api/v2/users/${encodeURIComponent(userId)}/agent/apps/${encodeURIComponent(serviceName)}`,
    { method: "DELETE" }
  )
}

export async function deleteAgentSnapshot(
  userId: string,
  projectDir: string
): Promise<void> {
  const { getAuth } = await import("firebase/auth")
  const user = getAuth().currentUser
  if (!user) return
  const resp = await fetchWithDittoHeadersForUser(
    user,
    `${getAPIBaseURL()}/api/v2/users/${userId}/agent/snapshots/${encodeURIComponent(projectDir)}`,
    { method: "DELETE" }
  )
  if (!resp.ok) {
    const body = await resp.text().catch(() => "")
    throw new Error(`Delete snapshot failed (${resp.status}): ${body}`)
  }
}

const RedeployResultSchema = z.object({
  status: z.string(),
  serviceName: z.string(),
  serviceUrl: z.string(),
})
export type RedeployResult = z.infer<typeof RedeployResultSchema>

export async function redeployAgentApp(
  userId: string,
  projectDir: string,
  kgID: string
): Promise<RedeployResult> {
  return fetchDittoAPIOrThrow(
    `/api/v2/users/${encodeURIComponent(userId)}/agent/apps/${encodeURIComponent(projectDir)}/redeploy?kg=${encodeURIComponent(kgID)}`,
    RedeployResultSchema,
    { method: "POST", expectedUserID: userId }
  )
}

/** Legacy pause control remains compatible with pre-Router runners. */
export async function resumeAgentJob(
  userId: string,
  jobId: string
): Promise<void> {
  await fetchDittoAPIOrThrow(
    `/api/v2/users/${encodeURIComponent(userId)}/agent/jobs/${encodeURIComponent(jobId)}/resume`,
    z.object({ status: z.string() }),
    { method: "POST" }
  )
}
