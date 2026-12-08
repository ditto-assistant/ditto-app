import { z } from "zod"
import type {
  DesktopXWriteReceipt,
  DesktopXWriteRequest,
} from "@/types/desktop"
import {
  xLocalAuthClient,
  type XLocalStatus,
  type XWriteApprovalMode,
} from "./xLocalAuth"

/**
 * Renderer client & proposal schema for device-local X write actions
 * (create post, reply, repost, quote post, send DM).
 *
 * Aligned with Option 2 (local x.com browser session sealed in Ditto Desktop's
 * OS keychain via `desktop/xLocalAuth.ts` + `desktop/xWriteService.ts`):
 * - Zero X Developer App, zero OAuth `client_id`, zero cloud token custody.
 * - Raw session cookies (`auth_token`, `ct0`, etc.) never cross IPC to the
 *   renderer and never reach Ditto cloud.
 * - Supports both default `"always_ask"` approval cards (`approvedByUserClick: true`)
 *   and opt-in `"allow_autonomous"` mode (re-verified against the OS keychain
 *   policy inside Electron main process).
 * - DM text and local PINs are never logged or stored in browser storage or
 *   Ditto cloud.
 */

export const X_STANDARD_POST_LIMIT = 280
export const X_LONG_POST_LIMIT = 25_000
export const X_DM_MAX_LENGTH = 10_000
export const X_WEIGHTED_URL_LENGTH = 23

const URL_TOKEN_REGEX = /https?:\/\/[^\s<>"]+/g
const NUMERIC_ID_REGEX = /^[0-9]{1,24}$/
const PIN_REGEX = /^[0-9]{4,16}$/

export const XWriteActionSchema = z.enum([
  "create_post",
  "reply_post",
  "repost",
  "quote_post",
  "send_dm",
])
export type XWriteAction = z.infer<typeof XWriteActionSchema>

export const XWriteMediaAttachmentSchema = z.object({
  name: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number().optional(),
  altText: z.string().optional(),
  artifactId: z.string().optional(),
})
export type XWriteMediaAttachment = z.infer<typeof XWriteMediaAttachmentSchema>

export const XWriteProposalSpecSchema = z.object({
  proposalId: z.string().min(1),
  toolCallId: z.string().optional(),
  toolName: z.string().min(1),
  action: XWriteActionSchema,
  editable: z.boolean(),
  text: z.string().optional(),
  maxLength: z.number().optional(),
  targetAccount: z.string().optional(),
  targetPostId: z.string().optional(),
  targetPostUrl: z.string().optional(),
  targetAuthor: z.string().optional(),
  targetPreview: z.string().optional(),
  replySettings: z
    .enum([
      "everyone",
      "mentionedUsers",
      "following",
      "subscribers",
      "verified",
    ])
    .optional(),
  recipientHandle: z.string().optional(),
  recipientUserId: z.string().optional(),
  dmConversationId: z.string().optional(),
  encryptedDm: z.boolean().optional(),
  dmProtocolNotice: z.string().optional(),
  mediaAttachments: z.array(XWriteMediaAttachmentSchema).optional(),
  contentRedacted: z.boolean().optional(),
})
export type XWriteProposalSpec = z.infer<typeof XWriteProposalSpecSchema>

export const XWriteProposalSchema = z.object({
  ok: z.boolean().optional(),
  kind: z.literal("x_write_proposal"),
  status: z.string(),
  executionTarget: z.literal("device_local").default("device_local"),
  neverAutoPost: z.boolean().default(true),
  requiresExplicitApproval: z.boolean().default(true),
  message: z.string().default(""),
  spec: XWriteProposalSpecSchema,
})
export type XWriteProposal = z.infer<typeof XWriteProposalSchema>

export function parseXWriteProposal(value: unknown): XWriteProposal | null {
  const result = XWriteProposalSchema.safeParse(value)
  return result.success ? result.data : null
}

/**
 * Counts post length using X's standard URL weighting (every http(s) URL
 * counts as 23 characters regardless of length).
 */
export function countXWeightedLength(text: string): number {
  if (!text) return 0
  let total = Array.from(text).length
  const matches = text.match(URL_TOKEN_REGEX)
  if (matches) {
    for (const url of matches) {
      total = total - Array.from(url).length + X_WEIGHTED_URL_LENGTH
    }
  }
  return total
}

export type XWriteUserApproval =
  | {
      /** Explicit user approval click on the card. */
      readonly approvedByUserClick: true
      readonly approvedAt?: number
      readonly editedText?: string
      readonly localDmPin?: string
      readonly uploadedMediaIds?: readonly string[]
    }
  | {
      /**
       * Unattended agent execution — ONLY permitted when Ditto Desktop's
       * keychain-backed `policy.writeApprovalMode === "allow_autonomous"`.
       * Electron main process re-verifies this policy directly from the vault.
       */
      readonly approvedByUserClick?: false
      readonly autonomous: true
      readonly editedText?: string
      readonly localDmPin?: string
      readonly uploadedMediaIds?: readonly string[]
    }

export interface XWriteExecutionReceipt {
  readonly action: XWriteAction
  readonly postId?: string
  readonly postUrl?: string
  readonly targetPostId?: string
  readonly reposted?: boolean
  readonly dmEventId?: string
  readonly dmConversationId?: string
  readonly dmContentOmitted?: boolean
}

export type XWriteErrorCode =
  | "requires_desktop"
  | "not_connected"
  | "approval_required"
  | "user_presence_unavailable"
  | "user_presence_denied"
  | "invalid_draft"
  | "x_dm_pin_required"
  | "x_dm_encrypted_protocol_required"
  | "x_api_error"
  | "stopped"
  | "cancelled"
  | "failed"

export class XWriteError extends Error {
  readonly code: XWriteErrorCode

  constructor(code: XWriteErrorCode, message: string) {
    super(message)
    this.name = "XWriteError"
    this.code = code
  }
}

export interface XWriteBridgeAdapter {
  getStatus(): Promise<XLocalStatus>
  execute(
    request: DesktopXWriteRequest
  ): Promise<
    | { ok: true; value: DesktopXWriteReceipt }
    | { ok: false; code: string; message?: string }
  >
}

export interface ExecuteXWriteOptions {
  adapter?: XWriteBridgeAdapter
}

function defaultDesktopAdapter(): XWriteBridgeAdapter {
  return {
    async getStatus(): Promise<XLocalStatus> {
      const res = await xLocalAuthClient.status()
      if (res.ok) return res.value
      return {
        supported: false,
        platform: "unsupported",
        connected: false,
        vaultAvailable: false,
        storageBackend: "requires_desktop",
        pendingAuth: false,
        userPresenceSupported: false,
        account: null,
        connectedAt: null,
        policy: {
          requireUserPresence: false,
          writeApprovalMode: "always_ask",
        },
      }
    },
    async execute(request: DesktopXWriteRequest) {
      const bridge =
        typeof window !== "undefined" ? window.dittoDesktop?.xWrite : null
      if (!bridge) {
        return {
          ok: false,
          code: "requires_desktop",
          message:
            "Open Ditto Desktop on your computer to run X actions through your local x.com session.",
        }
      }
      return bridge.execute(request)
    },
  }
}

function scrubSecrets(
  message: string,
  secrets: readonly (string | undefined)[]
): string {
  let out = message
  for (const s of secrets) {
    if (s && s.length >= 3) {
      out = out.split(s).join("[REDACTED]")
    }
  }
  return out
}

function mapErrorCode(raw: string): XWriteErrorCode {
  switch (raw) {
    case "requires_desktop":
    case "not_connected":
    case "approval_required":
    case "user_presence_unavailable":
    case "user_presence_denied":
    case "x_dm_pin_required":
    case "x_dm_encrypted_protocol_required":
    case "x_api_error":
    case "stopped":
    case "cancelled":
      return raw
    case "invalid_request":
      return "invalid_draft"
    default:
      return "failed"
  }
}

function defaultMessageForCode(code: XWriteErrorCode): string {
  switch (code) {
    case "requires_desktop":
      return "Open Ditto Desktop on your computer to post or send DMs through your local x.com session."
    case "not_connected":
      return "Connect your X account in Ditto Desktop settings first. Session cookies stay in your device keychain."
    case "approval_required":
      return "Explicit approval on the card is required before this X action can run."
    case "user_presence_denied":
      return "Touch ID / user presence confirmation was cancelled; nothing was sent to X."
    case "user_presence_unavailable":
      return "Touch ID is required by your X settings but unavailable on this device; nothing was sent."
    case "stopped":
    case "cancelled":
      return "X action stopped because your local X connection was closed or disconnected."
    case "x_dm_pin_required":
      return "Enter your X DM PIN (4 or more digits) on this computer. Your PIN never leaves your device."
    case "x_dm_encrypted_protocol_required":
      return "X's encrypted DM protocol requires X's end-to-end encrypted session with your PIN. Open X directly so this message is never downgraded to plaintext."
    default:
      return "Could not complete the X action on this device."
  }
}

/**
 * Checks whether an X write proposal may execute unattended under the current
 * Desktop session policy (`writeApprovalMode === "allow_autonomous"`).
 */
export function isAutonomousWriteAllowed(
  status: Pick<XLocalStatus, "supported" | "connected" | "policy">
): boolean {
  return (
    status.supported &&
    status.connected &&
    status.policy.writeApprovalMode === "allow_autonomous"
  )
}

/**
 * Executes one X write proposal through Ditto Desktop's Electron main-process
 * `XWriteService` -> `XLocalAuthManager`.
 *
 * - Never sends X cookies, tokens, DM text, or PINs to Ditto cloud.
 * - Enforces `always_ask` (requires explicit `approvedByUserClick: true`) and
 *   supports opt-in `allow_autonomous` (`autonomous: true` when Desktop policy
 *   allows it, re-verified against OS keychain inside main process).
 */
export async function executeXWriteAction(
  proposal: XWriteProposal,
  approval: XWriteUserApproval,
  options: ExecuteXWriteOptions = {}
): Promise<XWriteExecutionReceipt> {
  const adapter = options.adapter ?? defaultDesktopAdapter()
  const spec = proposal.spec

  const status = await adapter.getStatus()
  if (!status.supported) {
    throw new XWriteError(
      "requires_desktop",
      defaultMessageForCode("requires_desktop")
    )
  }
  if (!status.connected) {
    throw new XWriteError(
      "not_connected",
      defaultMessageForCode("not_connected")
    )
  }

  const explicitClick = approval?.approvedByUserClick === true
  const autonomousRequested =
    !explicitClick && "autonomous" in approval && approval.autonomous === true
  const mode: XWriteApprovalMode = status.policy.writeApprovalMode

  if (!explicitClick && !(autonomousRequested && mode === "allow_autonomous")) {
    throw new XWriteError(
      "approval_required",
      defaultMessageForCode("approval_required")
    )
  }

  const resolvedText = (
    spec.editable && approval.editedText !== undefined
      ? approval.editedText
      : (spec.text ?? "")
  ).trim()

  if (spec.action !== "repost") {
    if (!resolvedText) {
      throw new XWriteError("invalid_draft", "Draft text cannot be empty.")
    }
    if (spec.action === "send_dm") {
      if (Array.from(resolvedText).length > X_DM_MAX_LENGTH) {
        throw new XWriteError(
          "invalid_draft",
          `DM exceeds X's ${X_DM_MAX_LENGTH}-character limit.`
        )
      }
      if (
        spec.encryptedDm &&
        !PIN_REGEX.test((approval.localDmPin ?? "").trim())
      ) {
        throw new XWriteError(
          "x_dm_pin_required",
          defaultMessageForCode("x_dm_pin_required")
        )
      }
    } else if (countXWeightedLength(resolvedText) > X_LONG_POST_LIMIT) {
      throw new XWriteError(
        "invalid_draft",
        `Post exceeds maximum supported length (${X_LONG_POST_LIMIT} characters).`
      )
    }
  }

  if (
    (spec.action === "reply_post" ||
      spec.action === "repost" ||
      spec.action === "quote_post") &&
    (!spec.targetPostId || !NUMERIC_ID_REGEX.test(spec.targetPostId))
  ) {
    throw new XWriteError(
      "invalid_draft",
      "Missing valid numeric target X post ID."
    )
  }

  const secretsToRedact = [
    approval.localDmPin,
    spec.action === "send_dm" ? resolvedText : undefined,
  ]

  const result = await adapter.execute({
    action: spec.action,
    ...(spec.action !== "repost" ? { text: resolvedText } : {}),
    ...(spec.targetPostId ? { targetPostId: spec.targetPostId } : {}),
    ...(spec.replySettings ? { replySettings: spec.replySettings } : {}),
    ...(approval.uploadedMediaIds && approval.uploadedMediaIds.length > 0
      ? { mediaIds: [...approval.uploadedMediaIds] }
      : {}),
    ...(spec.recipientHandle ? { recipientHandle: spec.recipientHandle } : {}),
    ...(spec.recipientUserId ? { recipientUserId: spec.recipientUserId } : {}),
    ...(spec.dmConversationId
      ? { dmConversationId: spec.dmConversationId }
      : {}),
    ...(spec.encryptedDm ? { encryptedDm: true } : {}),
    ...(approval.localDmPin ? { localDmPin: approval.localDmPin.trim() } : {}),
    userApproved: explicitClick,
  })

  if (!result.ok) {
    const code = mapErrorCode(result.code)
    const message = scrubSecrets(
      result.message || defaultMessageForCode(code),
      secretsToRedact
    )
    throw new XWriteError(code, message)
  }

  return {
    action: result.value.action,
    ...(result.value.postId ? { postId: result.value.postId } : {}),
    ...(result.value.postUrl ? { postUrl: result.value.postUrl } : {}),
    ...(result.value.targetPostId
      ? { targetPostId: result.value.targetPostId }
      : {}),
    ...(result.value.reposted !== undefined
      ? { reposted: result.value.reposted }
      : {}),
    ...(result.value.dmEventId ? { dmEventId: result.value.dmEventId } : {}),
    ...(result.value.dmConversationId
      ? { dmConversationId: result.value.dmConversationId }
      : {}),
    ...(spec.action === "send_dm" ? { dmContentOmitted: true } : {}),
  }
}
