import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import type { Result } from "@/types/common"
import { type SendEdits, SendPresentationSchema } from "./sendPresentation"
import { StandingApprovalStatusSchema } from "./standingApprovalStatus"

export type { SendEdits, SendPresentation } from "./sendPresentation"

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

export const ChatAppReadInfoSchema = z.object({
  app: z.string(),
  appName: z.string(),
  spaceId: z.string(),
  spaceName: z.string(),
  prompt: z.string(),
  ownerUid: z.string().nullish().catch(undefined),
  requesterName: z.string().nullish().catch(undefined),
})

export type ChatAppReadInfo = z.infer<typeof ChatAppReadInfoSchema>

/**
 * Who asked, in names the reader may see. `client` is what the calling program
 * says it is; nothing checks it. Absent on a server that does not send it.
 */
export const RequestedBySchema = z
  .object({
    client: z.string().nullish(),
    agent: z.string().nullish(),
    endpoint: z.string().nullish(),
    workflow: z.string().nullish(),
    session: z.string().nullish(),
    person: z.string().nullish(),
  })
  .nullish()
  .catch(undefined)

/**
 * The server's row. `toolName` and `arguments` are what approving executes, so
 * the card renders them rather than the chat envelope: a tool result can carry
 * any JSON, including a lookalike envelope that reuses a real approval id.
 */
export const ToolApprovalSchema = z.object({
  id: z.string(),
  status: ToolApprovalStatusSchema,
  requestId: z.string().nullish().catch(undefined),
  toolName: z.string(),
  toolTitle: z.string().nullish(),
  summary: z.string().nullish(),
  arguments: z.record(z.string(), z.unknown()).nullish(),
  result: z.unknown().optional(),
  error: z.string().nullish(),
  /** Reference of the decision that recorded a failure (backend request id). */
  errorRef: z.string().nullish(),
  createdAt: z.string().nullish().catch(undefined),
  expiresAt: z.string().nullish(),
  /**
   * Set on a pending card that opened again because its tool changed: what
   * happened, written for the person, its machine code, the host the tool is
   * reached at now and what it says about itself now. A card closed for such a
   * reason has only the code.
   */
  note: z.string().nullish().catch(undefined),
  noteCode: z.string().nullish().catch(undefined),
  /** Stands for the tool this row describes. Approving sends it back. */
  shownMark: z.string().nullish().catch(undefined),
  toolHost: z.string().nullish().catch(undefined),
  toolDescription: z.string().nullish().catch(undefined),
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
   * How the server describes a held send it understands better than its raw
   * arguments (DITTO-2469): a Telegram, WhatsApp or Slack message (who it
   * goes to and what it says, never the connection, account and session ids
   * the call carries) or a Gmail email (from, to, subject and body).
   * `editableFields` lists what approving may change.
   */
  presentation: SendPresentationSchema.nullish().catch(undefined),
  /** True when the server requires a verified passkey proof to approve this purchase. */
  requiresPasskey: z.boolean().nullish().catch(undefined),
  /** Narrow standing approval eligibility or active grant metadata. */
  standingApproval: StandingApprovalStatusSchema.nullish().catch(undefined),
  /** Per-space, per-app chat-app read approval metadata. */
  chatAppRead: ChatAppReadInfoSchema.nullish().catch(undefined),
  /** Actor UID who triggered this approval when distinct from the owner. */
  calledByUid: z.string().nullish().catch(undefined),
  requestedBy: RequestedBySchema,
  endpointId: z.string().nullish().catch(undefined),
  /** Local computer approval metadata (DITTO-3258). */
  surface: z.string().nullish().catch(undefined),
  computerId: z.string().nullish().catch(undefined),
  computerName: z.string().nullish().catch(undefined),
  computerActionClass: z.string().nullish().catch(undefined),
  computerTargetApp: z.string().nullish().catch(undefined),
  computerTargetOrigin: z.string().nullish().catch(undefined),
  screenshotUrl: z.string().nullish().catch(undefined),
  canGrantScoped: z.boolean().nullish().catch(undefined),
})

export type ToolApproval = z.infer<typeof ToolApprovalSchema>
export type ToolApprovalDelivery = NonNullable<ToolApproval["delivery"]>

/**
 * The `shownMark` of the row the person decided on. Every approval has to say
 * which one that was: the server refuses a call whose tool is not the one that
 * was shown. NOT_SHOWN is for a screen that has no such row.
 */
export type ShownMark = string | undefined
export const NOT_SHOWN: ShownMark = undefined

export const toolApprovalPath = (approvalId: string) =>
  `/api/v5/tool-approvals/${encodeURIComponent(approvalId)}`

/**
 * `edits` replaces only the named fields of a send whose row lists them in
 * `presentation.editableFields`; the server checks every one, replaces
 * nothing else and runs exactly that, once. `expectedSender` is the address
 * the card showed an email coming from: the server refuses rather than send
 * from another account, and pins the call to it even when nothing was
 * edited. `always` also remembers the person's standing permission for this
 * tool (or, for a tool that runs any operation, this one operation) in this
 * chat's graph, so the next such call runs without a card. The server
 * refuses it for an action that cannot carry one, before anything runs.
 * `textShown` says that the card showed the whole request; the server takes a
 * job's call on a memory only with it.
 */
export function approveToolApproval(
  approvalId: string,
  options: {
    shownMark: ShownMark
    always?: boolean
    edits?: SendEdits
    expectedSender?: string
    passkeyProof?: string
    grantDurationMinutes?: number
    textShown?: boolean
  }
): Promise<Result<ToolApproval>> {
  const body: {
    always?: true
    edits?: SendEdits
    expectedSender?: string
    passkeyProof?: string
    shownMark?: string
    grantDurationMinutes?: number
    textShown?: true
  } = {}
  if (options.always && !options.passkeyProof) body.always = true
  if (options.edits && Object.keys(options.edits).length > 0)
    body.edits = options.edits
  if (options.expectedSender) body.expectedSender = options.expectedSender
  if (options.passkeyProof) body.passkeyProof = options.passkeyProof
  if (options.shownMark) body.shownMark = options.shownMark
  if (options.textShown) body.textShown = true
  if (
    typeof options.grantDurationMinutes === "number" &&
    options.grantDurationMinutes > 0
  ) {
    body.grantDurationMinutes = options.grantDurationMinutes
  }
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
