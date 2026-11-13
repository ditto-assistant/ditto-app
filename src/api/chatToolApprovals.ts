import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import type { Result } from "@/types/common"

/**
 * One call held in the backend's tool_approvals queue (see backend
 * pkg/services/toolgate). Chat parks outbound Google Workspace actions such as
 * gmail_send here and renders them as an approval card. Approving runs that
 * single call, and once every call the agent was waiting on is decided the
 * backend starts the agent's next turn in that chat (DITTO-2468), so it
 * carries on with the result without anyone typing "continue".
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
  /** Reference of the decision that recorded a failure (backend request id). */
  errorRef: z.string().nullish(),
  expiresAt: z.string().nullish(),
  /**
   * Provider-side outcome of an approved connected-chat send (GroupMe),
   * resolved by the server from the durable send receipt on every read.
   * `pending` means the provider's answer was uncertain: the message may be in
   * the conversation, so it must not be sent again without checking.
   */
  delivery: z
    .object({
      status: z.enum(["delivered", "failed", "pending"]),
      provider: z.string().nullish(),
      operationId: z.string().nullish(),
      messageId: z.string().nullish(),
    })
    .nullish()
    .catch(undefined),
  /**
   * How the server describes a held call it understands better than its raw
   * arguments (DITTO-2469). Today a Telegram message: the conversation it goes
   * to and what it says, without the connection, account and session ids the
   * call carries. `editable` means approving may send `text` instead.
   */
  presentation: z
    .object({
      kind: z.literal("connected_send"),
      provider: z.string(),
      recipient: z.string().nullish(),
      recipientIsSelf: z.boolean().nullish(),
      text: z.string(),
      attachments: z.number().int().nonnegative().nullish(),
      isReply: z.boolean().nullish(),
      editable: z.boolean(),
      maxLength: z.number().int().positive(),
    })
    .nullish()
    .catch(undefined),
})

export type ToolApproval = z.infer<typeof ToolApprovalSchema>

export const toolApprovalPath = (approvalId: string) =>
  `/api/v5/tool-approvals/${encodeURIComponent(approvalId)}`

/**
 * `text` replaces the message of a send whose row is `presentation.editable`.
 * `always` also remembers the person's standing permission for this tool (or,
 * for a tool that runs any operation, this one operation) in this chat's
 * graph, so the next such call runs without a card. The server refuses it for
 * an action that cannot carry one, before anything runs.
 */
export function approveToolApproval(
  approvalId: string,
  options: { always?: boolean; text?: string } = {}
): Promise<Result<ToolApproval>> {
  const body: { always?: true; text?: string } = {}
  if (options.always) body.always = true
  // The person's own wording for an editable send. The server checks it,
  // replaces only the message text and runs exactly that, once.
  if (options.text !== undefined) body.text = options.text
  return fetchDittoAPI(
    `${toolApprovalPath(approvalId)}/approve`,
    ToolApprovalSchema,
    { method: "POST", body }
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
