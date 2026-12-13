import { ipcRenderer } from "electron"
import type { IpcRendererEvent } from "electron"

const CHANNEL = "desktop:instagram-write"
const SCHEDULE_EVENT_CHANNEL = "desktop:instagram-schedule-event"

export type DesktopInstagramWriteAction =
  | "create_post"
  | "schedule_post"
  | "cancel_scheduled_post"

export interface DesktopInstagramMediaFileInput {
  readonly filePath: string
  readonly altText?: string
}

export interface DesktopInstagramWriteRequest {
  readonly proposalId?: string
  readonly idempotencyKey?: string
  readonly action: DesktopInstagramWriteAction
  readonly caption?: string
  readonly location?: string
  readonly mediaFiles?: readonly DesktopInstagramMediaFileInput[]
  readonly scheduledFor?: string
  readonly timezone?: string
  readonly scheduledPostId?: string
}

export interface DesktopInstagramWriteReceipt {
  readonly action: DesktopInstagramWriteAction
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

export type DesktopInstagramProposalOutcome =
  | "pending"
  | "in_flight"
  | "uncertain"
  | "confirmed"

export interface DesktopInstagramProposalStatus {
  readonly proposalId: string
  readonly executed: boolean
  readonly outcome?: DesktopInstagramProposalOutcome
  readonly receipt?: DesktopInstagramWriteReceipt
  readonly executedAt?: string
}

export type DesktopInstagramScheduledPostStatus =
  | "scheduled"
  | "publishing"
  | "published"
  | "failed"
  | "uncertain"
  | "cancelled"
  | "missed"
  | "scheduled_on_instagram"

export interface DesktopInstagramScheduledPost {
  readonly id: string
  readonly proposalId: string
  readonly status: DesktopInstagramScheduledPostStatus
  readonly scheduledFor: string
  readonly timezone?: string
  readonly caption: string
  readonly location?: string
  readonly accountUsername?: string
  readonly mediaCount: number
  readonly mediaNames: readonly string[]
  readonly isCarousel: boolean
  readonly createdAt: string
  readonly updatedAt: string
  readonly publishedAt?: string
  readonly postId?: string
  readonly postUrl?: string
  readonly errorMessage?: string
}

export interface DesktopInstagramPickedMediaFile {
  readonly filePath: string
  readonly fileName: string
  readonly mimeType: "image/jpeg" | "image/png" | "image/webp"
  readonly sizeBytes: number
  readonly altText?: string
  readonly artifactId?: string
}

export interface DesktopInstagramStageArtifactMediaItem {
  readonly agentId: string
  readonly artifactId: string
  readonly kg?: string
  readonly name?: string
  readonly altText?: string
}

export interface DesktopInstagramStageArtifactMediaRequest {
  readonly apiBaseUrl: string
  readonly bearerToken: string
  readonly items: readonly DesktopInstagramStageArtifactMediaItem[]
}

const VALID_ACTIONS = new Set<string>([
  "create_post",
  "schedule_post",
  "cancel_scheduled_post",
])

const VALID_OUTCOMES = new Set<string>([
  "pending",
  "in_flight",
  "uncertain",
  "confirmed",
])

const VALID_SCHED_STATUSES = new Set<string>([
  "scheduled",
  "publishing",
  "published",
  "failed",
  "uncertain",
  "cancelled",
  "missed",
  "scheduled_on_instagram",
])

function sanitizeReceipt(raw: unknown): DesktopInstagramWriteReceipt | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  if (typeof r.action !== "string" || !VALID_ACTIONS.has(r.action)) return null
  return {
    action: r.action as DesktopInstagramWriteAction,
    ...(typeof r.postId === "string" ? { postId: r.postId } : {}),
    ...(typeof r.postUrl === "string" ? { postUrl: r.postUrl } : {}),
    ...(typeof r.profileUrl === "string" ? { profileUrl: r.profileUrl } : {}),
    ...(typeof r.mediaCount === "number" ? { mediaCount: r.mediaCount } : {}),
    ...(typeof r.isCarousel === "boolean" ? { isCarousel: r.isCarousel } : {}),
    ...(typeof r.scheduledPostId === "string"
      ? { scheduledPostId: r.scheduledPostId }
      : {}),
    ...(typeof r.scheduledFor === "string"
      ? { scheduledFor: r.scheduledFor }
      : {}),
    ...(typeof r.cancelled === "boolean" ? { cancelled: r.cancelled } : {}),
    ...(r.heldBy === "instagram" || r.heldBy === "this_computer"
      ? { heldBy: r.heldBy }
      : {}),
    ...(r.publishedNow === true ? { publishedNow: true } : {}),
  }
}

function sanitizeScheduledPost(
  raw: unknown
): DesktopInstagramScheduledPost | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  if (
    typeof r.id !== "string" ||
    typeof r.proposalId !== "string" ||
    typeof r.status !== "string" ||
    !VALID_SCHED_STATUSES.has(r.status) ||
    typeof r.scheduledFor !== "string" ||
    typeof r.caption !== "string"
  ) {
    return null
  }
  const mediaNames = Array.isArray(r.mediaNames)
    ? r.mediaNames.filter((n): n is string => typeof n === "string")
    : []
  return {
    id: r.id,
    proposalId: r.proposalId,
    status: r.status as DesktopInstagramScheduledPostStatus,
    scheduledFor: r.scheduledFor,
    ...(typeof r.timezone === "string" ? { timezone: r.timezone } : {}),
    caption: r.caption,
    ...(typeof r.location === "string" ? { location: r.location } : {}),
    ...(typeof r.accountUsername === "string"
      ? { accountUsername: r.accountUsername }
      : {}),
    mediaCount:
      typeof r.mediaCount === "number" ? r.mediaCount : mediaNames.length,
    mediaNames,
    isCarousel: r.isCarousel === true,
    createdAt: typeof r.createdAt === "string" ? r.createdAt : "",
    updatedAt: typeof r.updatedAt === "string" ? r.updatedAt : "",
    ...(typeof r.publishedAt === "string"
      ? { publishedAt: r.publishedAt }
      : {}),
    ...(typeof r.postId === "string" ? { postId: r.postId } : {}),
    ...(typeof r.postUrl === "string" ? { postUrl: r.postUrl } : {}),
    ...(typeof r.errorMessage === "string"
      ? { errorMessage: r.errorMessage }
      : {}),
  }
}

function sanitizePickedFile(
  raw: unknown
): DesktopInstagramPickedMediaFile | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  if (
    typeof r.filePath !== "string" ||
    typeof r.fileName !== "string" ||
    typeof r.sizeBytes !== "number" ||
    (r.mimeType !== "image/jpeg" &&
      r.mimeType !== "image/png" &&
      r.mimeType !== "image/webp")
  ) {
    return null
  }
  return {
    filePath: r.filePath,
    fileName: r.fileName,
    mimeType: r.mimeType,
    sizeBytes: r.sizeBytes,
    ...(typeof r.altText === "string" && r.altText
      ? { altText: r.altText }
      : {}),
    ...(typeof r.artifactId === "string" && r.artifactId
      ? { artifactId: r.artifactId }
      : {}),
  }
}

export const instagramWritePreload = {
  async execute(
    request: DesktopInstagramWriteRequest
  ): Promise<
    | { ok: true; value: DesktopInstagramWriteReceipt }
    | { ok: false; code: string; message?: string }
  > {
    if (
      !request ||
      typeof request !== "object" ||
      !VALID_ACTIONS.has(request.action)
    ) {
      return { ok: false, code: "invalid_request" }
    }
    const cleanPayload: DesktopInstagramWriteRequest = {
      action: request.action,
      ...(typeof request.proposalId === "string"
        ? { proposalId: request.proposalId }
        : {}),
      ...(typeof request.idempotencyKey === "string"
        ? { idempotencyKey: request.idempotencyKey }
        : {}),
      ...(typeof request.caption === "string"
        ? { caption: request.caption }
        : {}),
      ...(typeof request.location === "string"
        ? { location: request.location }
        : {}),
      ...(Array.isArray(request.mediaFiles)
        ? {
            mediaFiles: request.mediaFiles
              .filter(
                (m) =>
                  m &&
                  typeof m === "object" &&
                  typeof m.filePath === "string" &&
                  m.filePath.trim().length > 0
              )
              .map((m) => ({
                filePath: m.filePath,
                ...(typeof m.altText === "string"
                  ? { altText: m.altText }
                  : {}),
              })),
          }
        : {}),
      ...(typeof request.scheduledFor === "string"
        ? { scheduledFor: request.scheduledFor }
        : {}),
      ...(typeof request.timezone === "string"
        ? { timezone: request.timezone }
        : {}),
      ...(typeof request.scheduledPostId === "string"
        ? { scheduledPostId: request.scheduledPostId }
        : {}),
    }
    try {
      const res = (await ipcRenderer.invoke(
        CHANNEL,
        "execute",
        cleanPayload
      )) as {
        ok?: boolean
        value?: unknown
        code?: unknown
        message?: unknown
      } | null
      if (!res || res.ok !== true) {
        return {
          ok: false,
          code: typeof res?.code === "string" ? res.code : "failed",
          ...(typeof res?.message === "string" ? { message: res.message } : {}),
        }
      }
      const receipt = sanitizeReceipt(res.value)
      if (!receipt) return { ok: false, code: "failed" }
      return { ok: true, value: receipt }
    } catch {
      return { ok: false, code: "failed" }
    }
  },

  async getProposalStatus(
    proposalId: string
  ): Promise<
    | { ok: true; status: DesktopInstagramProposalStatus }
    | { ok: false; code: string; message?: string }
  > {
    try {
      const res = (await ipcRenderer.invoke(
        CHANNEL,
        "proposal-status",
        typeof proposalId === "string" ? proposalId : ""
      )) as {
        ok?: boolean
        status?: Record<string, unknown>
        code?: unknown
        message?: unknown
      } | null
      if (!res || res.ok !== true || !res.status) {
        return {
          ok: false,
          code: typeof res?.code === "string" ? res.code : "failed",
          ...(typeof res?.message === "string" ? { message: res.message } : {}),
        }
      }
      const s = res.status
      const outcome =
        typeof s.outcome === "string" && VALID_OUTCOMES.has(s.outcome)
          ? (s.outcome as DesktopInstagramProposalOutcome)
          : undefined
      const receipt = sanitizeReceipt(s.receipt) ?? undefined
      return {
        ok: true,
        status: {
          proposalId:
            typeof s.proposalId === "string" ? s.proposalId : proposalId,
          executed: s.executed === true,
          ...(outcome ? { outcome } : {}),
          ...(receipt ? { receipt } : {}),
          ...(typeof s.executedAt === "string"
            ? { executedAt: s.executedAt }
            : {}),
        },
      }
    } catch {
      return { ok: false, code: "failed" }
    }
  },

  async listScheduled(): Promise<
    | { ok: true; posts: DesktopInstagramScheduledPost[] }
    | { ok: false; code: string; message?: string }
  > {
    try {
      const res = (await ipcRenderer.invoke(CHANNEL, "list-scheduled")) as {
        ok?: boolean
        posts?: unknown[]
        code?: unknown
        message?: unknown
      } | null
      if (!res || res.ok !== true || !Array.isArray(res.posts)) {
        return {
          ok: false,
          code: typeof res?.code === "string" ? res.code : "failed",
          ...(typeof res?.message === "string" ? { message: res.message } : {}),
        }
      }
      const posts = res.posts
        .map(sanitizeScheduledPost)
        .filter((p): p is DesktopInstagramScheduledPost => p !== null)
      return { ok: true, posts }
    } catch {
      return { ok: false, code: "failed" }
    }
  },

  async cancelScheduled(
    scheduleId: string
  ): Promise<
    | { ok: true; post: DesktopInstagramScheduledPost }
    | { ok: false; code: string; message?: string }
  > {
    try {
      const res = (await ipcRenderer.invoke(
        CHANNEL,
        "cancel-scheduled",
        typeof scheduleId === "string" ? scheduleId : ""
      )) as {
        ok?: boolean
        post?: unknown
        code?: unknown
        message?: unknown
      } | null
      if (!res || res.ok !== true) {
        return {
          ok: false,
          code: typeof res?.code === "string" ? res.code : "failed",
          ...(typeof res?.message === "string" ? { message: res.message } : {}),
        }
      }
      const post = sanitizeScheduledPost(res.post)
      if (!post) return { ok: false, code: "failed" }
      return { ok: true, post }
    } catch {
      return { ok: false, code: "failed" }
    }
  },

  async publishScheduledNow(
    scheduleId: string
  ): Promise<
    | { ok: true; post: DesktopInstagramScheduledPost }
    | { ok: false; code: string; message?: string }
  > {
    try {
      const res = (await ipcRenderer.invoke(
        CHANNEL,
        "publish-scheduled-now",
        typeof scheduleId === "string" ? scheduleId : ""
      )) as {
        ok?: boolean
        post?: unknown
        code?: unknown
        message?: unknown
      } | null
      if (!res || res.ok !== true) {
        return {
          ok: false,
          code: typeof res?.code === "string" ? res.code : "failed",
          ...(typeof res?.message === "string" ? { message: res.message } : {}),
        }
      }
      const post = sanitizeScheduledPost(res.post)
      if (!post) return { ok: false, code: "failed" }
      return { ok: true, post }
    } catch {
      return { ok: false, code: "failed" }
    }
  },

  async pickMediaFiles(): Promise<
    | { ok: true; files: DesktopInstagramPickedMediaFile[] }
    | { ok: false; code: string; message?: string }
  > {
    try {
      const res = (await ipcRenderer.invoke(CHANNEL, "pick-media-files")) as {
        ok?: boolean
        files?: unknown[]
        code?: unknown
        message?: unknown
      } | null
      if (!res || res.ok !== true || !Array.isArray(res.files)) {
        return {
          ok: false,
          code: typeof res?.code === "string" ? res.code : "failed",
          ...(typeof res?.message === "string" ? { message: res.message } : {}),
        }
      }
      const files = res.files
        .map(sanitizePickedFile)
        .filter((f): f is DesktopInstagramPickedMediaFile => f !== null)
      return { ok: true, files }
    } catch {
      return { ok: false, code: "failed" }
    }
  },

  async stageArtifactMedia(
    request: DesktopInstagramStageArtifactMediaRequest
  ): Promise<
    | { ok: true; files: DesktopInstagramPickedMediaFile[] }
    | { ok: false; code: string; message?: string }
  > {
    if (
      !request ||
      typeof request !== "object" ||
      typeof request.apiBaseUrl !== "string" ||
      typeof request.bearerToken !== "string" ||
      !Array.isArray(request.items)
    ) {
      return { ok: false, code: "invalid_request" }
    }
    const cleanItems: DesktopInstagramStageArtifactMediaItem[] = request.items
      .filter(
        (item): item is DesktopInstagramStageArtifactMediaItem =>
          Boolean(item) &&
          typeof item === "object" &&
          typeof item.artifactId === "string" &&
          item.artifactId.trim().length > 0
      )
      .map((item) => ({
        agentId:
          typeof item.agentId === "string" && item.agentId.trim()
            ? item.agentId.trim()
            : "main",
        artifactId: item.artifactId.trim(),
        ...(typeof item.kg === "string" && item.kg.trim()
          ? { kg: item.kg.trim() }
          : {}),
        ...(typeof item.name === "string" && item.name.trim()
          ? { name: item.name.trim() }
          : {}),
        ...(typeof item.altText === "string" && item.altText.trim()
          ? { altText: item.altText.trim() }
          : {}),
      }))
    try {
      const res = (await ipcRenderer.invoke(CHANNEL, "stage-artifact-media", {
        apiBaseUrl: request.apiBaseUrl,
        bearerToken: request.bearerToken,
        items: cleanItems,
      })) as {
        ok?: boolean
        files?: unknown[]
        code?: unknown
        message?: unknown
      } | null
      if (!res || res.ok !== true || !Array.isArray(res.files)) {
        return {
          ok: false,
          code: typeof res?.code === "string" ? res.code : "failed",
          ...(typeof res?.message === "string" ? { message: res.message } : {}),
        }
      }
      const files = res.files
        .map(sanitizePickedFile)
        .filter((f): f is DesktopInstagramPickedMediaFile => f !== null)
      return { ok: true, files }
    } catch {
      return { ok: false, code: "failed" }
    }
  },

  async setFeatureEnabled(
    input:
      | boolean
      | {
          readonly enabled: boolean
          readonly apiBaseUrl?: string
          readonly bearerToken?: string
        }
  ): Promise<
    | { ok: true; enabled: boolean }
    | { ok: false; code: string; message?: string }
  > {
    const payload =
      typeof input === "boolean"
        ? { enabled: input }
        : {
            enabled: input?.enabled === true,
            ...(typeof input?.apiBaseUrl === "string"
              ? { apiBaseUrl: input.apiBaseUrl }
              : {}),
            ...(typeof input?.bearerToken === "string"
              ? { bearerToken: input.bearerToken }
              : {}),
          }
    try {
      const res = (await ipcRenderer.invoke(
        CHANNEL,
        "set-feature-enabled",
        payload
      )) as {
        ok?: boolean
        enabled?: unknown
        code?: unknown
        message?: unknown
      } | null
      if (!res || res.ok !== true) {
        return {
          ok: false,
          code: typeof res?.code === "string" ? res.code : "failed",
          ...(typeof res?.message === "string" ? { message: res.message } : {}),
        }
      }
      return { ok: true, enabled: res.enabled === true }
    } catch {
      return { ok: false, code: "failed" }
    }
  },

  onScheduleChange(
    callback: (posts: DesktopInstagramScheduledPost[]) => void
  ): () => void {
    const listener = (_event: IpcRendererEvent, raw: unknown) => {
      if (!Array.isArray(raw)) return
      const posts = raw
        .map(sanitizeScheduledPost)
        .filter((p): p is DesktopInstagramScheduledPost => p !== null)
      callback(posts)
    }
    ipcRenderer.on(SCHEDULE_EVENT_CHANNEL, listener)
    return () => ipcRenderer.removeListener(SCHEDULE_EVENT_CHANNEL, listener)
  },
}
