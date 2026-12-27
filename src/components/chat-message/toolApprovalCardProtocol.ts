import { z } from "zod"
import { ChatAppReadInfoSchema } from "@/api/chatToolApprovals"

/**
 * Envelope the backend returns in place of a held tool call (backend
 * pkg/api/v2/chatv2-tool-approval.go). The call has NOT run; it waits in the
 * tool_approvals queue until the user answers this card or it expires.
 *
 * Only `approvalId` is trusted. Everything the card shows once loaded, and
 * everything Approve executes, comes from the server row: a tool result can
 * carry arbitrary JSON, including a lookalike envelope reusing a real id.
 */
const ToolApprovalProposalSchema = z.object({
  kind: z.literal("tool_approval_proposal"),
  approvalId: z.string().nullish(),
  status: z.string().nullish(),
  message: z.string().nullish(),
  spec: z.object({
    approvalId: z.string().min(1),
    toolName: z.string(),
    toolTitle: z.string().nullish(),
    summary: z.string().nullish(),
    arguments: z.record(z.string(), z.unknown()).nullish(),
    expiresAt: z.string().nullish(),
    /** The operation a generic "run an operation" tool performs (HighLevel's
     * execute_operation), as the connection's own schema names it. */
    operation: z.string().nullish(),
    /** The connected app's display name, for an MCP call. */
    app: z.string().nullish(),
    /** Argument labels in Title Case from the backend's one case formatter
     * (go-kit caseconv). Values always come from the server row. */
    fields: z
      .array(z.object({ key: z.string(), label: z.string() }).passthrough())
      .nullish()
      .catch(undefined),
    /** Present when the card may offer "Always allow". */
    alwaysAllowKey: z.string().nullish(),
    /** Present when the space chat-app read gate pauses a chat-app read in a shared space. */
    chatAppRead: ChatAppReadInfoSchema.nullish().catch(undefined),
    /** A send the agent finished talking around: it is not waiting on it. */
    continue: z.boolean().nullish(),
  }),
})

export type ToolApprovalProposal = z.infer<typeof ToolApprovalProposalSchema>

export function parseToolApprovalProposal(
  value: unknown
): ToolApprovalProposal | null {
  const result = ToolApprovalProposalSchema.safeParse(value)
  return result.success ? result.data : null
}
