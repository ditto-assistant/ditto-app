import { z } from "zod"
import { RequestedBySchema, type ShownMark } from "@/api/chatToolApprovals"
import { SendPresentationSchema } from "@/api/sendPresentation"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

/**
 * Tool approvals: gated tool calls held for a human.
 *
 * A destructive, outbound or configuration-changing tool called through one of
 * your inference endpoints does not run. It parks, and the caller — usually a
 * coding agent on your laptop — is told the call was queued and continues
 * without it.
 *
 * The important thing for any UI built on this: **approving does not resume
 * anything.** The request that parked the call is over, and on a Code Mode
 * endpoint the sandboxed script that made it has finished and its workspace has
 * been discarded. Approving executes that one tool, on its own, and stores the
 * result on the approval. Copy that implies the agent picks up where it left off
 * is wrong.
 */
const ToolApprovalSchema = z.object({
  id: z.string(),
  status: z.string(),
  surface: z.string().optional().default(""),
  endpointId: z.string().optional().default(""),
  companyId: z.string().optional().default(""),
  recipeRunId: z.string().optional().default(""),
  sessionId: z.string().optional().default(""),
  /**
   * Every call one inbound request parked shares a requestId. A single
   * `run_code` script can hold a dozen tools, and those are one decision to the
   * person looking at them, not a dozen.
   */
  requestId: z.string().optional().default(""),
  seq: z.number().optional().default(0),
  toolName: z.string(),
  toolTitle: z.string().optional().default(""),
  mcpServerId: z.string().optional().default(""),
  summary: z.string().optional().default(""),
  /**
   * Why it was held, and who decided. `tierSource: "annotations"` means the MCP
   * server itself declared the tool destructive; `"heuristic"` means Ditto
   * inferred it from the tool's name. Worth surfacing — they are different
   * levels of confidence and a person deciding deserves to know which.
   */
  tier: z.string().optional().default(""),
  tierSource: z.string().optional().default(""),
  arguments: z.unknown().optional(),
  result: z.unknown().optional(),
  error: z.string().optional().default(""),
  createdAt: z.string().optional().default(""),
  expiresAt: z.string().optional().default(""),
  executedAt: z.string().optional(),
  requiresPasskey: z.boolean().nullish().catch(false).default(false),
  computerId: z.string().nullish().catch("").default(""),
  computerName: z.string().nullish().catch("").default(""),
  computerActionClass: z.string().nullish().catch("").default(""),
  computerTargetApp: z.string().nullish().catch("").default(""),
  computerTargetOrigin: z.string().nullish().catch("").default(""),
  screenshotUrl: z.string().nullish().catch("").default(""),
  canGrantScoped: z.boolean().nullish().catch(false).default(false),
  /** Set on a pending call that was opened again (see chatToolApprovals). */
  note: z.string().nullish().catch(undefined),
  noteCode: z.string().nullish().catch(undefined),
  /** Stands for the tool this row describes. Approving sends it back. */
  shownMark: z.string().nullish().catch(undefined),
  /** The chat it waits in, only for a person who may open that chat. */
  chat: z
    .object({ graphId: z.string(), sessionId: z.string().trim().min(1) })
    .nullish()
    .catch(undefined),
  requestedBy: RequestedBySchema,
  /** A send in words, as its chat card shows it. */
  presentation: SendPresentationSchema.nullish().catch(undefined),
})

export type ToolApproval = z.infer<typeof ToolApprovalSchema>

const DecidableSchema = z.object({
  approvals: z.array(ToolApprovalSchema).optional().default([]),
  canDecide: z.boolean().optional().default(false),
})

/**
 * GET /api/v5/tool-approvals — the calls this person can actually answer.
 *
 * The inbox row is NOT enough on its own, which is what this exists to fix. A
 * notification is written once, when the call parks, and nothing rewrites it
 * when the approval is answered — so a row whose approval has been approved, or
 * rejected, or decided by a colleague in the console, still looks answerable.
 * Before this, the pane offered Allow and "Don't run" on settled approvals
 * indefinitely, including across a reload, and clicking them produced a 409.
 *
 * The server's default queue is exactly the right source: it returns the
 * pending, unexpired rows the CALLER is entitled to decide — their own plus the
 * organizations they manage — so intersecting the inbox with it resolves all
 * three cases at once (answered here, answered elsewhere, never answerable by
 * this person) in a single request.
 */
export async function listDecidableToolApprovals(): Promise<ToolApproval[]> {
  // The server's maximum, not its default of 50. This list is used to decide
  // whether an inbox row is still answerable, so a row omitted by paging would
  // silently lose its buttons rather than merely being absent from a listing —
  // the failure would look like the bug this function exists to fix. 200 also
  // comfortably exceeds the inbox's own 50-row window.
  const res = await fetchDittoAPIOrThrow(
    () => "/api/v5/tool-approvals?limit=200",
    DecidableSchema
  )
  return res.approvals
}

/**
 * POST /api/v5/tool-approvals/{id}/approve — run this one tool now.
 *
 * The server claims the row before executing, so a double click cannot send the
 * side effect twice: the second call answers 409 rather than deleting anything
 * a second time.
 */
export async function approveToolApproval(
  id: string,
  options: {
    shownMark: ShownMark
    passkeyProof?: string
    grantDurationMinutes?: number
    fromNotification?: boolean
  }
): Promise<ToolApproval> {
  const body: {
    passkeyProof?: string
    shownMark?: string
    grantDurationMinutes?: number
    fromNotification?: boolean
  } = {}
  if (options.passkeyProof) body.passkeyProof = options.passkeyProof
  if (options.shownMark) body.shownMark = options.shownMark
  if (
    typeof options.grantDurationMinutes === "number" &&
    options.grantDurationMinutes > 0
  ) {
    body.grantDurationMinutes = options.grantDurationMinutes
  }
  if (options.fromNotification) {
    body.fromNotification = true
  }
  return fetchDittoAPIOrThrow(
    () => `/api/v5/tool-approvals/${encodeURIComponent(id)}/approve`,
    ToolApprovalSchema,
    {
      method: "POST",
      ...(Object.keys(body).length > 0 ? { body } : {}),
    }
  )
}

/** POST /api/v5/tool-approvals/{id}/reject — the tool never runs. */
export async function rejectToolApproval(id: string): Promise<ToolApproval> {
  return fetchDittoAPIOrThrow(
    () => `/api/v5/tool-approvals/${encodeURIComponent(id)}/reject`,
    ToolApprovalSchema,
    { method: "POST" }
  )
}
