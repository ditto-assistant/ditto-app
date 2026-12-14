import { z } from "zod"
import type {
  DesktopInstagramPickedMediaFile,
  DesktopInstagramProposalStatus,
  DesktopInstagramScheduledPost,
  DesktopInstagramStageArtifactMediaRequest,
  DesktopInstagramWriteReceipt,
  DesktopInstagramWriteRequest,
} from "@/types/desktop"
import {
  instagramLocalAuthClient,
  type InstagramLocalStatus,
  type InstagramWriteApprovalMode,
} from "./instagramLocalAuth"

/**
 * Renderer client & proposal schema for device-local Instagram post and
 * scheduling actions (single image, carousel 2–10 images, scheduled post,
 * cancel scheduled post — DITTO-3681).
 *
 * Mirrors `src/lib/xWriteClient.ts`:
 * - Credentials and cookies stay strictly inside Ditto Desktop's local Chrome
 *   profile and never cross IPC or touch Ditto cloud.
 * - Under `always_ask` (default), Electron main process owns final confirmation
 *   via a native OS dialog; the renderer cannot self-assert approval.
 */

export const INSTAGRAM_CAPTION_MAX_LENGTH = 2_200
export const INSTAGRAM_MAX_CAROUSEL_ITEMS = 10

const SAFE_INSTAGRAM_WEB_HOSTS = new Set(["instagram.com", "www.instagram.com"])
const SAFE_ARTIFACT_SEGMENT_RE = /^[A-Za-z0-9._:@-]{1,128}$/

export function isSafeInstagramWebUrl(raw?: string | null): boolean {
  if (!raw) return false
  try {
    const parsed = new URL(raw.trim())
    return (
      parsed.protocol === "https:" &&
      SAFE_INSTAGRAM_WEB_HOSTS.has(parsed.hostname.toLowerCase())
    )
  } catch {
    return false
  }
}

export function parseDittoArtifactUri(
  raw?: string | null
): { readonly agentId: string; readonly artifactId: string } | null {
  const trimmed = (raw ?? "").trim()
  if (!trimmed || !trimmed.toLowerCase().startsWith("ditto://")) return null
  try {
    const parsed = new URL(trimmed)
    if (
      parsed.protocol !== "ditto:" ||
      parsed.hostname.toLowerCase() !== "artifact" ||
      parsed.username !== "" ||
      parsed.password !== "" ||
      parsed.port !== "" ||
      parsed.search !== "" ||
      parsed.hash !== ""
    ) {
      return null
    }
    const parts = parsed.pathname.replace(/^\/+/, "").split("/")
    if (parts.length !== 2) return null
    const agentId = decodeURIComponent(parts[0]).trim()
    const artifactId = decodeURIComponent(parts[1]).trim()
    if (
      !SAFE_ARTIFACT_SEGMENT_RE.test(agentId) ||
      !SAFE_ARTIFACT_SEGMENT_RE.test(artifactId) ||
      agentId === "." ||
      agentId === ".." ||
      artifactId === "." ||
      artifactId === ".." ||
      agentId.includes("/") ||
      artifactId.includes("/")
    ) {
      return null
    }
    return { agentId, artifactId }
  } catch {
    return null
  }
}

export function resolveInstagramAttachmentArtifactRef(
  attachment: InstagramWriteMediaAttachment
): {
  readonly agentId: string
  readonly artifactId: string
  readonly kg?: string
} | null {
  const fromUri =
    parseDittoArtifactUri(attachment.artifactUri) ??
    parseDittoArtifactUri(attachment.artifactId)
  if (fromUri) {
    return {
      // The URI names both halves; never pair its artifact with another agent.
      agentId: fromUri.agentId,
      artifactId: fromUri.artifactId,
      ...(extractKgFromContentPath(attachment.contentPath)
        ? { kg: extractKgFromContentPath(attachment.contentPath) }
        : {}),
    }
  }
  const id = attachment.artifactId?.trim() ?? ""
  if (!id || !SAFE_ARTIFACT_SEGMENT_RE.test(id) || id === "." || id === "..") {
    return null
  }
  const agentId = attachment.agentId?.trim() || "main"
  if (
    !SAFE_ARTIFACT_SEGMENT_RE.test(agentId) ||
    agentId === "." ||
    agentId === ".."
  ) {
    return null
  }
  const kg = extractKgFromContentPath(attachment.contentPath)
  return { agentId, artifactId: id, ...(kg ? { kg } : {}) }
}

function extractKgFromContentPath(contentPath?: string): string | undefined {
  if (!contentPath) return undefined
  const idx = contentPath.indexOf("?")
  if (idx < 0) return undefined
  try {
    const params = new URLSearchParams(contentPath.slice(idx + 1))
    const kg = params.get("kg")?.trim()
    return kg || undefined
  } catch {
    return undefined
  }
}

export const InstagramWriteActionSchema = z.enum([
  "create_post",
  "schedule_post",
  "cancel_scheduled_post",
])
export type InstagramWriteAction = z.infer<typeof InstagramWriteActionSchema>

export const InstagramWriteMediaAttachmentSchema = z.object({
  name: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number().optional(),
  altText: z.string().optional(),
  artifactId: z.string().optional(),
  agentId: z.string().optional(),
  artifactUri: z.string().optional(),
  contentPath: z.string().optional(),
  path: z.string().optional(),
})
export type InstagramWriteMediaAttachment = z.infer<
  typeof InstagramWriteMediaAttachmentSchema
>

export const InstagramWriteProposalSpecSchema = z.object({
  proposalId: z.string().min(1),
  toolCallId: z.string().optional(),
  idempotencyKey: z.string().optional(),
  toolName: z.string().min(1),
  action: InstagramWriteActionSchema,
  postKind: z.enum(["single", "carousel"]).optional(),
  editable: z.boolean(),
  caption: z.string().optional(),
  maxCaptionLength: z.number().optional(),
  location: z.string().optional(),
  scheduledFor: z.string().optional(),
  timezone: z.string().optional(),
  scheduledPostId: z.string().optional(),
  captionPreview: z.string().optional(),
  targetAccount: z.string().optional(),
  mediaAttachments: z.array(InstagramWriteMediaAttachmentSchema).optional(),
})
export type InstagramWriteProposalSpec = z.infer<
  typeof InstagramWriteProposalSpecSchema
>

export const InstagramWriteProposalSchema = z.object({
  ok: z.boolean().optional(),
  kind: z.literal("instagram_write_proposal"),
  status: z.string(),
  executionTarget: z.literal("device_local").default("device_local"),
  neverAutoPost: z.boolean().default(true),
  requiresExplicitApproval: z.boolean().default(true),
  message: z.string().default(""),
  spec: InstagramWriteProposalSpecSchema,
})
export type InstagramWriteProposal = z.infer<
  typeof InstagramWriteProposalSchema
>

export function parseInstagramWriteProposal(
  value: unknown
): InstagramWriteProposal | null {
  const result = InstagramWriteProposalSchema.safeParse(value)
  return result.success ? result.data : null
}

export interface InstagramSelectedMediaSlide {
  readonly filePath: string
  readonly fileName: string
  readonly mimeType: "image/jpeg" | "image/png" | "image/webp"
  readonly sizeBytes: number
  readonly altText?: string
}

export type InstagramWriteUserApproval =
  | {
      readonly approvedByUserClick: true
      readonly editedCaption?: string
      readonly editedScheduledFor?: string
      readonly editedTimezone?: string
      readonly mediaSlides?: readonly InstagramSelectedMediaSlide[]
    }
  | {
      readonly approvedByUserClick?: false
      readonly autonomous: true
      readonly editedCaption?: string
      readonly editedScheduledFor?: string
      readonly editedTimezone?: string
      readonly mediaSlides?: readonly InstagramSelectedMediaSlide[]
    }

export interface InstagramWriteExecutionReceipt {
  readonly action: InstagramWriteAction
  readonly postId?: string
  readonly postUrl?: string
  readonly profileUrl?: string
  readonly mediaCount?: number
  readonly isCarousel?: boolean
  readonly scheduledPostId?: string
  readonly scheduledFor?: string
  readonly cancelled?: boolean
  /** Who publishes a scheduled post: Instagram itself, or this computer. */
  readonly heldBy?: "instagram" | "this_computer"
  /** Instagram ignored the schedule and published immediately. */
  readonly publishedNow?: boolean
}

export type InstagramWriteErrorCode =
  | "requires_desktop"
  | "not_connected"
  | "session_expired"
  | "account_mismatch"
  | "disallowed_host"
  | "feature_disabled"
  | "approval_required"
  | "already_executed"
  | "duplicate_in_flight"
  | "outcome_uncertain"
  | "user_presence_unavailable"
  | "user_presence_denied"
  | "invalid_draft"
  | "browser_unavailable"
  | "composer_unavailable"
  | "upload_failed"
  | "schedule_not_found"
  | "stopped"
  | "cancelled"
  | "failed"

export class InstagramWriteError extends Error {
  readonly code: InstagramWriteErrorCode

  constructor(code: InstagramWriteErrorCode, message: string) {
    super(message)
    this.name = "InstagramWriteError"
    this.code = code
  }
}

export interface InstagramWriteBridgeAdapter {
  getStatus(): Promise<InstagramLocalStatus>
  execute(
    request: DesktopInstagramWriteRequest
  ): Promise<
    | { ok: true; value: DesktopInstagramWriteReceipt }
    | { ok: false; code: string; message?: string }
  >
  getProposalStatus?(
    proposalId: string
  ): Promise<
    | { ok: true; status: DesktopInstagramProposalStatus }
    | { ok: false; code: string; message?: string }
  >
  listScheduled?(): Promise<
    | { ok: true; posts: DesktopInstagramScheduledPost[] }
    | { ok: false; code: string; message?: string }
  >
  cancelScheduled?(
    scheduleId: string
  ): Promise<
    | { ok: true; post: DesktopInstagramScheduledPost }
    | { ok: false; code: string; message?: string }
  >
  publishScheduledNow?(
    scheduleId: string
  ): Promise<
    | { ok: true; post: DesktopInstagramScheduledPost }
    | { ok: false; code: string; message?: string }
  >
  pickMediaFiles?(): Promise<
    | { ok: true; files: DesktopInstagramPickedMediaFile[] }
    | { ok: false; code: string; message?: string }
  >
  stageArtifactMedia?(
    request: DesktopInstagramStageArtifactMediaRequest
  ): Promise<
    | { ok: true; files: DesktopInstagramPickedMediaFile[] }
    | { ok: false; code: string; message?: string }
  >
  onScheduleChange?(
    callback: (posts: DesktopInstagramScheduledPost[]) => void
  ): () => void
}

export interface ExecuteInstagramWriteOptions {
  adapter?: InstagramWriteBridgeAdapter
}

export function defaultDesktopInstagramWriteAdapter(): InstagramWriteBridgeAdapter {
  return {
    async getStatus(): Promise<InstagramLocalStatus> {
      const res = await instagramLocalAuthClient.status()
      if (res.ok) return res.value
      return {
        supported: res.code !== "requires_desktop",
        platform: res.code === "requires_desktop" ? "unsupported" : "desktop",
        connected: false,
        browserAvailable: false,
        storageBackend:
          res.code === "requires_desktop" ? "requires_desktop" : "unavailable",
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
    async execute(request: DesktopInstagramWriteRequest) {
      const bridge =
        typeof window !== "undefined"
          ? window.dittoDesktop?.instagramWrite
          : null
      if (!bridge) {
        return {
          ok: false,
          code: "requires_desktop",
          message:
            "Open Ditto Desktop on your computer to publish or schedule Instagram posts through your local Chrome session.",
        }
      }
      return bridge.execute(request)
    },
    async getProposalStatus(proposalId: string) {
      const bridge =
        typeof window !== "undefined"
          ? window.dittoDesktop?.instagramWrite
          : null
      if (!bridge?.getProposalStatus) {
        return { ok: true, status: { proposalId, executed: false } }
      }
      return bridge.getProposalStatus(proposalId)
    },
    async listScheduled() {
      const bridge =
        typeof window !== "undefined"
          ? window.dittoDesktop?.instagramWrite
          : null
      if (!bridge?.listScheduled) {
        return { ok: true, posts: [] }
      }
      return bridge.listScheduled()
    },
    async cancelScheduled(scheduleId: string) {
      const bridge =
        typeof window !== "undefined"
          ? window.dittoDesktop?.instagramWrite
          : null
      if (!bridge?.cancelScheduled) {
        return { ok: false, code: "requires_desktop" }
      }
      return bridge.cancelScheduled(scheduleId)
    },
    async publishScheduledNow(scheduleId: string) {
      const bridge =
        typeof window !== "undefined"
          ? window.dittoDesktop?.instagramWrite
          : null
      if (!bridge?.publishScheduledNow) {
        return { ok: false, code: "requires_desktop" }
      }
      return bridge.publishScheduledNow(scheduleId)
    },
    async pickMediaFiles() {
      const bridge =
        typeof window !== "undefined"
          ? window.dittoDesktop?.instagramWrite
          : null
      if (!bridge?.pickMediaFiles) {
        return { ok: false, code: "requires_desktop" }
      }
      return bridge.pickMediaFiles()
    },
    async stageArtifactMedia(
      request: DesktopInstagramStageArtifactMediaRequest
    ) {
      const bridge =
        typeof window !== "undefined"
          ? window.dittoDesktop?.instagramWrite
          : null
      if (!bridge?.stageArtifactMedia) {
        return { ok: false, code: "requires_desktop" }
      }
      return bridge.stageArtifactMedia(request)
    },
    onScheduleChange(callback) {
      const bridge =
        typeof window !== "undefined"
          ? window.dittoDesktop?.instagramWrite
          : null
      if (!bridge?.onScheduleChange) return () => undefined
      return bridge.onScheduleChange(callback)
    },
  }
}

function mapErrorCode(raw: string): InstagramWriteErrorCode {
  switch (raw) {
    case "requires_desktop":
    case "not_connected":
    case "session_expired":
    case "account_mismatch":
    case "disallowed_host":
    case "feature_disabled":
    case "approval_required":
    case "already_executed":
    case "duplicate_in_flight":
    case "outcome_uncertain":
    case "user_presence_unavailable":
    case "user_presence_denied":
    case "browser_unavailable":
    case "composer_unavailable":
    case "upload_failed":
    case "schedule_not_found":
    case "stopped":
    case "cancelled":
      return raw
    case "invalid_request":
      return "invalid_draft"
    default:
      return "failed"
  }
}

function defaultMessageForCode(code: InstagramWriteErrorCode): string {
  switch (code) {
    case "requires_desktop":
      return "Open Ditto Desktop on your computer to post or schedule on Instagram through your local Chrome session."
    case "not_connected":
      return "Connect Instagram in Ditto Desktop Settings → Apps first. Your session stays inside your local Chrome profile."
    case "session_expired":
      return "Your Instagram session in Ditto Desktop Chrome was signed out. Sign in on instagram.com in Ditto Desktop and try again."
    case "account_mismatch":
      return "The active Instagram account in Ditto Desktop Chrome does not match the approved account. Switch back to the approved account or reconnect Instagram in Settings → Apps."
    case "disallowed_host":
      return "Refused a disallowed host for this Instagram action."
    case "feature_disabled":
      return "Local Instagram posting is currently disabled on this account."
    case "approval_required":
      return "Explicit confirmation is required before this Instagram action can run."
    case "already_executed":
      return "This Instagram action was already completed."
    case "duplicate_in_flight":
      return "An identical Instagram post is already executing. Wait for it to finish before trying again."
    case "outcome_uncertain":
      return "This Instagram post was already dispatched and its outcome could not be confirmed. Check Instagram directly before trying again."
    case "user_presence_denied":
      return "Touch ID confirmation was cancelled; nothing was posted or scheduled."
    case "user_presence_unavailable":
      return "Touch ID is required by your Instagram settings but unavailable on this device."
    case "browser_unavailable":
      return "Install Google Chrome or another Chromium browser on this computer to use local Instagram posting."
    case "composer_unavailable":
      return "Could not open Instagram's post composer in Ditto Desktop Chrome. Make sure instagram.com is loaded and signed in."
    case "schedule_not_found":
      return "That scheduled Instagram post could not be found on this computer."
    case "stopped":
    case "cancelled":
      return "Instagram action stopped because the local connection was closed or cancelled."
    default:
      return "Could not complete the Instagram action on this computer."
  }
}

export async function executeInstagramWriteAction(
  proposal: InstagramWriteProposal,
  approval: InstagramWriteUserApproval,
  options: ExecuteInstagramWriteOptions = {}
): Promise<InstagramWriteExecutionReceipt> {
  const adapter = options.adapter ?? defaultDesktopInstagramWriteAdapter()
  const spec = proposal.spec

  if (proposal.status !== "awaiting_confirmation") {
    throw new InstagramWriteError(
      "already_executed",
      "This Instagram proposal is already settled and cannot be run again."
    )
  }

  const status = await adapter.getStatus()
  if (!status.supported) {
    throw new InstagramWriteError(
      "requires_desktop",
      defaultMessageForCode("requires_desktop")
    )
  }
  if (!status.connected) {
    throw new InstagramWriteError(
      "not_connected",
      defaultMessageForCode("not_connected")
    )
  }

  const explicitClick = approval?.approvedByUserClick === true
  const autonomousRequested =
    !explicitClick && "autonomous" in approval && approval.autonomous === true
  const mode: InstagramWriteApprovalMode = status.policy.writeApprovalMode

  if (!explicitClick && !(autonomousRequested && mode === "allow_autonomous")) {
    throw new InstagramWriteError(
      "approval_required",
      defaultMessageForCode("approval_required")
    )
  }

  if (spec.action === "cancel_scheduled_post") {
    const schedId = spec.scheduledPostId?.trim() || ""
    if (!schedId) {
      throw new InstagramWriteError(
        "invalid_draft",
        "Missing scheduled post ID to cancel."
      )
    }
    const result = await adapter.execute({
      proposalId: spec.proposalId,
      ...(spec.idempotencyKey ? { idempotencyKey: spec.idempotencyKey } : {}),
      action: "cancel_scheduled_post",
      scheduledPostId: schedId,
    })
    if (!result.ok) {
      const code = mapErrorCode(result.code)
      throw new InstagramWriteError(
        code,
        result.message || defaultMessageForCode(code)
      )
    }
    return result.value
  }

  const resolvedCaption = (
    spec.editable && approval.editedCaption !== undefined
      ? approval.editedCaption
      : (spec.caption ?? "")
  ).trim()

  if (Array.from(resolvedCaption).length > INSTAGRAM_CAPTION_MAX_LENGTH) {
    throw new InstagramWriteError(
      "invalid_draft",
      `Instagram caption exceeds ${INSTAGRAM_CAPTION_MAX_LENGTH} characters.`
    )
  }

  const slides = approval.mediaSlides ?? []
  if (slides.length === 0) {
    throw new InstagramWriteError(
      "invalid_draft",
      "Attach at least 1 image (or 2–10 images for a carousel) before posting to Instagram."
    )
  }
  if (spec.postKind === "carousel" && slides.length < 2) {
    throw new InstagramWriteError(
      "invalid_draft",
      "Instagram carousels require at least 2 images."
    )
  }
  if (slides.length > INSTAGRAM_MAX_CAROUSEL_ITEMS) {
    throw new InstagramWriteError(
      "invalid_draft",
      `Instagram carousels support at most ${INSTAGRAM_MAX_CAROUSEL_ITEMS} images.`
    )
  }

  let resolvedScheduledFor: string | undefined
  if (spec.action === "schedule_post") {
    const rawSched = (
      approval.editedScheduledFor ??
      spec.scheduledFor ??
      ""
    ).trim()
    const parsedMs = Date.parse(rawSched)
    if (!rawSched || !Number.isFinite(parsedMs)) {
      throw new InstagramWriteError(
        "invalid_draft",
        "Choose a valid future date and time to schedule this Instagram post."
      )
    }
    if (parsedMs < Date.now() + 60_000) {
      throw new InstagramWriteError(
        "invalid_draft",
        "Scheduled time must be at least 1 minute in the future."
      )
    }
    resolvedScheduledFor = new Date(parsedMs).toISOString()
  }

  const result = await adapter.execute({
    proposalId: spec.proposalId,
    ...(spec.idempotencyKey ? { idempotencyKey: spec.idempotencyKey } : {}),
    action: spec.action,
    caption: resolvedCaption,
    ...(spec.location ? { location: spec.location } : {}),
    mediaFiles: slides.map((s) => ({
      filePath: s.filePath,
      ...(s.altText ? { altText: s.altText } : {}),
    })),
    ...(resolvedScheduledFor ? { scheduledFor: resolvedScheduledFor } : {}),
    ...((approval.editedTimezone ?? spec.timezone)
      ? { timezone: approval.editedTimezone ?? spec.timezone }
      : {}),
  })

  if (!result.ok) {
    const code = mapErrorCode(result.code)
    throw new InstagramWriteError(
      code,
      result.message || defaultMessageForCode(code)
    )
  }

  return result.value
}
