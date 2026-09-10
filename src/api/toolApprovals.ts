import { z } from "zod"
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
})

export type ToolApproval = z.infer<typeof ToolApprovalSchema>

// No list function here on purpose. The notifications inbox IS this app's queue
// — every pending approval arrives as a durable row with its id — so a second
// fetch of `GET /api/v5/tool-approvals` would be a parallel source of truth for
// the same thing. The console and the CLI, which have no inbox, list it
// directly.

/**
 * POST /api/v5/tool-approvals/{id}/approve — run this one tool now.
 *
 * The server claims the row before executing, so a double click cannot send the
 * side effect twice: the second call answers 409 rather than deleting anything
 * a second time.
 */
export async function approveToolApproval(id: string): Promise<ToolApproval> {
  return fetchDittoAPIOrThrow(
    () => `/api/v5/tool-approvals/${encodeURIComponent(id)}/approve`,
    ToolApprovalSchema,
    { method: "POST" }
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
