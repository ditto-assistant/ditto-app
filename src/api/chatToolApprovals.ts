import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import type { Result } from "@/types/common"

/**
 * One call held in the backend's tool_approvals queue (see backend
 * pkg/services/toolgate). Chat parks outbound Google Workspace actions such as
 * gmail_send here and renders them as an approval card; approving runs that
 * single call, it does not resume the reply that asked for it.
 */
const ToolApprovalStatusSchema = z.enum([
  "pending",
  "applying",
  "applied",
  "rejected",
  "expired",
  "failed",
])

/**
 * The server's row. `toolName` and `arguments` are what approving executes, so
 * the card renders them rather than the chat envelope: a tool result can carry
 * any JSON, including a lookalike envelope that reuses a real approval id.
 */
export const ToolApprovalSchema = z.object({
  id: z.string(),
  status: ToolApprovalStatusSchema,
  toolName: z.string(),
  toolTitle: z.string().nullish(),
  summary: z.string().nullish(),
  arguments: z.record(z.string(), z.unknown()).nullish(),
  result: z.unknown().optional(),
  error: z.string().nullish(),
  expiresAt: z.string().nullish(),
})

export type ToolApproval = z.infer<typeof ToolApprovalSchema>

export const toolApprovalPath = (approvalId: string) =>
  `/api/v5/tool-approvals/${encodeURIComponent(approvalId)}`

export function approveToolApproval(
  approvalId: string
): Promise<Result<ToolApproval>> {
  return fetchDittoAPI(
    `${toolApprovalPath(approvalId)}/approve`,
    ToolApprovalSchema,
    { method: "POST", body: {} }
  )
}

export function rejectToolApproval(
  approvalId: string
): Promise<Result<ToolApproval>> {
  return fetchDittoAPI(
    `${toolApprovalPath(approvalId)}/reject`,
    ToolApprovalSchema,
    { method: "POST", body: {} }
  )
}
