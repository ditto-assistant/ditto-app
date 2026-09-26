import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import type { Result } from "@/types/common"

/**
 * One call held in the backend's tool_approvals queue (see backend
 * pkg/services/toolgate). Chat parks outbound Google Workspace actions such as
 * gmail_send here and renders them as an approval card; approving runs that
 * single call, it does not resume the reply that asked for it.
 */
export const ToolApprovalStatusSchema = z.enum([
  "pending",
  "applying",
  "applied",
  "rejected",
  "expired",
  "failed",
])

export type ToolApprovalStatus = z.infer<typeof ToolApprovalStatusSchema>

export const ToolApprovalSchema = z.object({
  id: z.string(),
  status: ToolApprovalStatusSchema,
  toolName: z.string(),
  toolTitle: z.string().optional(),
  summary: z.string().default(""),
  error: z.string().optional(),
  expiresAt: z.string().optional(),
})

export type ToolApproval = z.infer<typeof ToolApprovalSchema>

const approvalPath = (approvalId: string) =>
  `/api/v5/tool-approvals/${encodeURIComponent(approvalId)}`

export function getToolApproval(
  approvalId: string
): Promise<Result<ToolApproval>> {
  return fetchDittoAPI(approvalPath(approvalId), ToolApprovalSchema)
}

export function approveToolApproval(
  approvalId: string
): Promise<Result<ToolApproval>> {
  return fetchDittoAPI(
    `${approvalPath(approvalId)}/approve`,
    ToolApprovalSchema,
    {
      method: "POST",
      body: {},
    }
  )
}

export function rejectToolApproval(
  approvalId: string
): Promise<Result<ToolApproval>> {
  return fetchDittoAPI(
    `${approvalPath(approvalId)}/reject`,
    ToolApprovalSchema,
    {
      method: "POST",
      body: {},
    }
  )
}
