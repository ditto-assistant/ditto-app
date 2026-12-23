import { z } from "zod"
import type {
  DesktopXWriteCapabilities,
  DesktopXWriteProposalStatus,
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
 * - Under `always_ask` (default), Electron main process owns final confirmation
 *   via a native OS dialog displaying the action, resolved target, and exact
 *   text; the renderer cannot self-assert approval over IPC.
 * - DM text and local PINs are never logged or stored in browser storage.
 */

export const X_STANDARD_POST_LIMIT = 280
export const X_LONG_POST_LIMIT = 25_000
export const X_DM_MAX_LENGTH = 10_000
export const X_WEIGHTED_URL_LENGTH = 23

const URL_TOKEN_REGEX = /https?:\/\/[^\s<>"]+/g
const NUMERIC_ID_REGEX = /^[0-9]{1,24}$/
const PIN_REGEX = /^[0-9]{4,16}$/

const SAFE_X_WEB_HOSTS = new Set([
  "x.com",
  "www.x.com",
  "mobile.x.com",
  "twitter.com",
  "www.twitter.com",
  "mobile.twitter.com",
])

/**
 * Validates that a URL is an HTTPS link strictly on x.com or twitter.com
 * before rendering it as an outbound anchor `href`.
 */
export function isSafeXWebUrl(raw?: string | null): boolean {
  if (!raw) return false
  try {
    const parsed = new URL(raw.trim())
    return (
      parsed.protocol === "https:" &&
      SAFE_X_WEB_HOSTS.has(parsed.hostname.toLowerCase())
    )
  } catch {
    return false
  }
}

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
  idempotencyKey: z.string().optional(),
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
 * Counts how many distinct DM recipient identifiers a proposal carries.
 * Valid DM proposals carry exactly 1 identifier so displayed target and
 * executed recipient can never disagree.
 */
export function countDmRecipientIdentifiers(
  spec: Pick<
    XWriteProposalSpec,
    "recipientHandle" | "recipientUserId" | "dmConversationId"
  >
): number {
  let count = 0
  if (spec.recipientHandle?.trim()) count += 1
  if (spec.recipientUserId?.trim()) count += 1
  if (spec.dmConversationId?.trim()) count += 1
  return count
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
      readonly senderAccountId?: string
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
  | "already_executed"
  | "duplicate_in_flight"
  | "outcome_uncertain"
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
  getProposalStatus?(
    proposalId: string
  ): Promise<
    | { ok: true; status: DesktopXWriteProposalStatus }
    | { ok: false; code: string; message?: string }
  >
  getCapabilities?(): Promise<
    | { ok: true; capabilities: DesktopXWriteCapabilities }
    | { ok: false; code: string }
  >
}

export interface ExecuteXWriteOptions {
  adapter?: XWriteBridgeAdapter
}

export function defaultDesktopXWriteAdapter(): XWriteBridgeAdapter {
  return {
    async getStatus(): Promise<XLocalStatus> {
      const res = await xLocalAuthClient.status()
      if (res.ok) return res.value
      if (res.code === "requires_desktop") {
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
      }
      return {
        supported: true,
        platform: "desktop",
        connected: false,
        vaultAvailable: false,
        storageBackend: "unavailable",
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
    async getProposalStatus(proposalId: string) {
      const bridge =
        typeof window !== "undefined" ? window.dittoDesktop?.xWrite : null
      if (!bridge?.getProposalStatus) {
        return {
          ok: true,
          status: { proposalId, executed: false },
        }
      }
      return bridge.getProposalStatus(proposalId)
    },
    async getCapabilities() {
      const bridge =
        typeof window !== "undefined" ? window.dittoDesktop?.xWrite : null
      if (!bridge?.getCapabilities) {
        return {
          ok: true,
          capabilities: { encryptedDmSupported: false },
        }
      }
      return bridge.getCapabilities()
    },
  }
}

function scrubSecrets(
  message: string,
  secrets: readonly (string | undefined)[],
  shortDmBody?: string
): string {
  const shortNeedle = shortDmBody?.trim()
  if (shortNeedle && shortNeedle.length < 3 && message.includes(shortNeedle)) {
    // Avoid corrupting unrelated English words (e.g. "ok" -> "c[REDACTED]ie")
    // while guaranteeing even 1-2 character DM bodies never echo in errors.
    return "X rejected the direct message request."
  }
  let out = message
  for (const s of secrets) {
    const secret = s?.trim()
    if (secret && secret.length >= 3) {
      out = out.split(secret).join("[REDACTED]")
    }
  }
  return out
}

function mapErrorCode(raw: string): XWriteErrorCode {
  switch (raw) {
    case "requires_desktop":
    case "not_connected":
    case "approval_required":
    case "already_executed":
    case "duplicate_in_flight":
    case "outcome_uncertain":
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
      return "Explicit confirmation is required before this X action can run."
    case "already_executed":
      return "This X action was already sent."
    case "duplicate_in_flight":
      return "An identical X action is already executing. Wait for it to finish before trying again."
    case "outcome_uncertain":
      return "This X action was already dispatched and its outcome could not be confirmed. Check X directly before trying again."
    case "user_presence_denied":
      return "Touch ID / user presence confirmation was cancelled; nothing was sent to X."
    case "user_presence_unavailable":
      return "Touch ID is required by your X settings but unavailable on this device; nothing was sent."
    case "stopped":
    case "cancelled":
      return "X action stopped because your local X connection was closed or disconnected."
    case "x_dm_pin_required":
      return "Enter your X DM PIN (4 to 16 digits) on this computer. Your PIN never leaves your device."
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
 * - Never self-asserts approval over IPC: under `always_ask`, main process
 *   presents a native OS confirmation dialog showing the resolved target and
 *   exact text.
 */
export async function executeXWriteAction(
  proposal: XWriteProposal,
  approval: XWriteUserApproval,
  options: ExecuteXWriteOptions = {}
): Promise<XWriteExecutionReceipt> {
  const adapter = options.adapter ?? defaultDesktopXWriteAdapter()
  const spec = proposal.spec

  if (proposal.status !== "awaiting_confirmation") {
    throw new XWriteError(
      "already_executed",
      "This X proposal is already settled and cannot be executed again."
    )
  }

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
  const senderId = approval.approvedByUserClick
    ? approval.senderAccountId
    : undefined
  const candidates = status.accounts ?? (status.account ? [status.account] : [])
  const sender = senderId
    ? candidates.find((item) => item.id === senderId)
    : spec.targetAccount
      ? candidates.find(
          (item) =>
            item.username.replace(/^@/, "").toLowerCase() ===
            spec.targetAccount?.replace(/^@/, "").toLowerCase()
        )
      : status.account
  if (!sender && (senderId || spec.targetAccount))
    throw new XWriteError(
      "not_connected",
      "The selected X account is no longer connected."
    )
  const mode: XWriteApprovalMode =
    status.accounts?.find((item) => item.id === sender?.id)?.policy
      .writeApprovalMode ?? status.policy.writeApprovalMode

  if (!explicitClick && !(autonomousRequested && mode === "allow_autonomous")) {
    throw new XWriteError(
      "approval_required",
      defaultMessageForCode("approval_required")
    )
  }

  // Refuse sending a post whose listed media attachments have not been uploaded
  // so the user never approves a post expecting media and sends text-only.
  if (
    (spec.mediaAttachments?.length ?? 0) > 0 &&
    !(approval.uploadedMediaIds && approval.uploadedMediaIds.length > 0)
  ) {
    throw new XWriteError(
      "invalid_draft",
      "Media attachments cannot be posted from this card until uploaded on your device."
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
      const recipientCount = countDmRecipientIdentifiers(spec)
      if (recipientCount !== 1) {
        throw new XWriteError(
          "invalid_draft",
          "DM requires exactly one recipient identifier (handle, user ID, or conversation ID)."
        )
      }
      if (
        spec.encryptedDm &&
        approval.localDmPin !== undefined &&
        !PIN_REGEX.test(approval.localDmPin.trim())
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

  // Note: `userApproved` is NOT sent from renderer to main. Electron main
  // process owns confirmation under `always_ask` via native OS dialog.
  const result = await adapter.execute({
    ...(sender ? { senderAccountId: sender.id } : {}),
    proposalId: spec.proposalId,
    ...(spec.idempotencyKey ? { idempotencyKey: spec.idempotencyKey } : {}),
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
  })

  if (!result.ok) {
    const code = mapErrorCode(result.code)
    const message = scrubSecrets(
      result.message || defaultMessageForCode(code),
      secretsToRedact,
      spec.action === "send_dm" ? resolvedText : undefined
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
