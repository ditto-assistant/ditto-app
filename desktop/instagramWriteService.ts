/**
 * Electron main-process executor & local scheduler for device-local Instagram
 * posts (single image and carousel, with caption) and scheduled publishing
 * backed strictly by Ditto Desktop's dedicated Chrome profile (DITTO-3681).
 *
 * Mirrors `desktop/xWriteService.ts`:
 * - Zero credentials or cookies stored or logged outside Chrome's local profile.
 * - Under `writeApprovalMode: "always_ask"` (default), approval is owned by
 *   Electron main process via a native OS confirmation dialog showing account,
 *   action (Post now vs Schedule), image count (single vs carousel), and full
 *   caption. The renderer CANNOT self-assert approval over IPC.
 * - Durable proposal-ID dedupe ledger prevents duplicate posting when outcomes
 *   are uncertain.
 * - Durable local scheduler stages verified image copies with SHA-256 digests,
 *   handles timers > 24.8 days safely without 32-bit `setTimeout` overflow,
 *   and marks overdue missed posts honestly on restart instead of blasting
 *   stale posts unexpectedly.
 */
import { app, BrowserWindow, dialog, ipcMain, powerMonitor } from "electron"
import type { IpcMainInvokeEvent, WebContents } from "electron"
import { createHash, randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import {
  InstagramCdpError,
  type InstagramNativeScheduleInput,
  type InstagramNativeScheduleResult,
  type InstagramPublishPostInput,
  type InstagramPublishPostResult,
} from "./instagramCdpDriver"
import {
  InstagramLocalAuthError,
  type InstagramLocalAuthErrorCode,
  type InstagramLocalSessionManager,
} from "./instagramLocalAuth"
import {
  containsForbiddenInstagramSecretKey,
  INSTAGRAM_LOCAL_DIR,
} from "./instagramLocalState"
import {
  detectImageMimeFromMagic,
  FileInstagramScheduleStore,
  INSTAGRAM_MAX_CAROUSEL_ITEMS,
  INSTAGRAM_MAX_IMAGE_BYTES,
  type InstagramScheduledPostRecord,
  type InstagramScheduledPostSummary,
  type InstagramScheduleStore,
  MemoryInstagramScheduleStore,
  toScheduledPostSummary,
  validateConfinedLocalImage,
  type ValidatedLocalImage,
  verifyStagedImageIntegrity,
} from "./instagramScheduleStore"
import { INSTAGRAM_NATIVE_MIN_LEAD_MS } from "./instagramNativeSchedule"

export const INSTAGRAM_WRITE_CHANNEL = "desktop:instagram-write"
export const INSTAGRAM_SCHEDULE_EVENT_CHANNEL =
  "desktop:instagram-schedule-event"

export const INSTAGRAM_CAPTION_MAX_LENGTH = 2_200
const MIN_SCHEDULE_LEAD_MS = 60_000
const MAX_SCHEDULE_HORIZON_MS = 75 * 24 * 60 * 60 * 1000
const MISSED_GRACE_WINDOW_MS = 15 * 60 * 1000
const MAX_TIMEOUT_CHUNK_MS = 24 * 60 * 60 * 1000 // Safe below 2^31-1 ms
const LEDGER_MAX_ENTRIES = 500
const PROPOSAL_ID_REGEX = /^[A-Za-z0-9_.:-]{1,128}$/
const IDEMPOTENCY_KEY_REGEX = /^[A-Za-z0-9_.:-]{8,128}$/

export type InstagramWriteActionType =
  | "create_post"
  | "schedule_post"
  | "cancel_scheduled_post"

export interface InstagramWriteMediaInput {
  readonly filePath: string
  readonly altText?: string
}

export interface InstagramWriteExecuteRequest {
  readonly proposalId?: string
  readonly idempotencyKey?: string
  readonly action: InstagramWriteActionType
  readonly caption?: string
  readonly location?: string
  readonly mediaFiles?: readonly InstagramWriteMediaInput[]
  readonly scheduledFor?: string
  readonly timezone?: string
  readonly scheduledPostId?: string
}

export interface InstagramWriteReceipt {
  readonly action: InstagramWriteActionType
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

export type InstagramWriteProposalOutcome =
  | "pending"
  | "in_flight"
  | "uncertain"
  | "confirmed"

export interface InstagramWriteProposalStatus {
  readonly proposalId: string
  readonly executed: boolean
  readonly outcome: InstagramWriteProposalOutcome
  readonly receipt?: InstagramWriteReceipt
  readonly executedAt?: string
}

export interface InstagramPickedMediaFile {
  readonly filePath: string
  readonly fileName: string
  readonly mimeType: "image/jpeg" | "image/png" | "image/webp"
  readonly sizeBytes: number
  readonly altText?: string
  readonly artifactId?: string
}

export interface InstagramStageArtifactMediaItem {
  readonly agentId: string
  readonly artifactId: string
  readonly kg?: string
  readonly name?: string
  readonly altText?: string
}

export interface InstagramStageArtifactMediaRequest {
  readonly apiBaseUrl: string
  readonly bearerToken: string
  readonly items: readonly InstagramStageArtifactMediaItem[]
}

export interface InstagramWriteConfirmationSummary {
  readonly action: InstagramWriteActionType
  readonly accountUsername?: string
  readonly caption?: string
  readonly location?: string
  readonly mediaCount: number
  readonly mediaNames: readonly string[]
  readonly isCarousel: boolean
  readonly scheduledFor?: string
  readonly timezone?: string
  readonly scheduledPostId?: string
}

export type InstagramWriteServiceErrorCode =
  | InstagramLocalAuthErrorCode
  | "disallowed_host"
  | "invalid_request"
  | "already_executed"
  | "duplicate_in_flight"
  | "outcome_uncertain"
  | "session_expired"
  | "account_mismatch"
  | "feature_disabled"
  | "composer_unavailable"
  | "upload_failed"
  | "schedule_not_found"
  | "browser_unavailable"
  | "unauthorized"

export class InstagramWriteServiceError extends Error {
  constructor(
    readonly code: InstagramWriteServiceErrorCode,
    message: string,
    readonly explicitRejection = false
  ) {
    super(message)
    this.name = "InstagramWriteServiceError"
  }
}

export interface InstagramWriteLedgerEntry {
  readonly proposalId: string
  readonly idempotencyKey?: string
  readonly outcome: "uncertain" | "confirmed"
  readonly receipt: InstagramWriteReceipt
  readonly executedAt: string
}

export interface InstagramWriteProposalLedger {
  get(proposalId: string): InstagramWriteLedgerEntry | null
  findByIdempotencyKey(idempotencyKey: string): InstagramWriteLedgerEntry | null
  record(entry: InstagramWriteLedgerEntry): void
  remove?(proposalId: string): void
}

const VALID_ACTIONS = new Set<string>([
  "create_post",
  "schedule_post",
  "cancel_scheduled_post",
])

function sanitizeReceipt(raw: Record<string, unknown>): InstagramWriteReceipt {
  const action = raw.action as InstagramWriteActionType
  return {
    action,
    ...(typeof raw.postId === "string" ? { postId: raw.postId } : {}),
    ...(typeof raw.postUrl === "string" ? { postUrl: raw.postUrl } : {}),
    ...(typeof raw.profileUrl === "string"
      ? { profileUrl: raw.profileUrl }
      : {}),
    ...(typeof raw.mediaCount === "number"
      ? { mediaCount: raw.mediaCount }
      : {}),
    ...(typeof raw.isCarousel === "boolean"
      ? { isCarousel: raw.isCarousel }
      : {}),
    ...(typeof raw.scheduledPostId === "string"
      ? { scheduledPostId: raw.scheduledPostId }
      : {}),
    ...(typeof raw.scheduledFor === "string"
      ? { scheduledFor: raw.scheduledFor }
      : {}),
    ...(typeof raw.cancelled === "boolean" ? { cancelled: raw.cancelled } : {}),
    ...(raw.heldBy === "instagram" || raw.heldBy === "this_computer"
      ? { heldBy: raw.heldBy }
      : {}),
    ...(raw.publishedNow === true ? { publishedNow: true } : {}),
  }
}

export class MemoryInstagramWriteProposalLedger implements InstagramWriteProposalLedger {
  private readonly entries = new Map<string, InstagramWriteLedgerEntry>()

  get(proposalId: string): InstagramWriteLedgerEntry | null {
    return this.entries.get(proposalId) ?? null
  }

  findByIdempotencyKey(
    idempotencyKey: string
  ): InstagramWriteLedgerEntry | null {
    const trimmed = idempotencyKey.trim()
    if (!trimmed) return null
    let confirmedMatch: InstagramWriteLedgerEntry | null = null
    for (const entry of this.entries.values()) {
      if (entry.idempotencyKey !== trimmed) continue
      if (entry.outcome === "uncertain") return entry
      confirmedMatch = entry
    }
    return confirmedMatch
  }

  record(entry: InstagramWriteLedgerEntry): void {
    this.entries.set(entry.proposalId, entry)
    if (this.entries.size > LEDGER_MAX_ENTRIES) {
      for (const [key, existing] of this.entries) {
        if (this.entries.size <= LEDGER_MAX_ENTRIES) break
        if (key !== entry.proposalId && existing.outcome !== "uncertain") {
          this.entries.delete(key)
        }
      }
    }
  }

  remove(proposalId: string): void {
    this.entries.delete(proposalId)
  }
}

export class FileInstagramWriteProposalLedger implements InstagramWriteProposalLedger {
  private readonly cache = new Map<string, InstagramWriteLedgerEntry>()
  private loaded = false

  constructor(
    private readonly filePath: string,
    private readonly logError: (
      message: string,
      error?: unknown
    ) => void = () => undefined
  ) {}

  private ensureLoaded(): void {
    if (this.loaded) return
    this.loaded = true
    try {
      if (!fs.existsSync(this.filePath)) return
      const info = fs.lstatSync(this.filePath)
      if (info.isSymbolicLink() || !info.isFile()) return
      const parsed = JSON.parse(
        fs.readFileSync(this.filePath, "utf8")
      ) as unknown
      if (!Array.isArray(parsed)) return
      for (const item of parsed) {
        if (!item || typeof item !== "object" || Array.isArray(item)) continue
        const rec = item as Record<string, unknown>
        if (
          typeof rec.proposalId === "string" &&
          PROPOSAL_ID_REGEX.test(rec.proposalId) &&
          typeof rec.executedAt === "string" &&
          rec.receipt &&
          typeof rec.receipt === "object"
        ) {
          const r = rec.receipt as Record<string, unknown>
          if (typeof r.action === "string" && VALID_ACTIONS.has(r.action)) {
            const receipt = sanitizeReceipt(r)
            const outcome: "uncertain" | "confirmed" =
              rec.outcome === "confirmed" ? "confirmed" : "uncertain"
            this.cache.set(rec.proposalId, {
              proposalId: rec.proposalId,
              ...(typeof rec.idempotencyKey === "string" &&
              IDEMPOTENCY_KEY_REGEX.test(rec.idempotencyKey)
                ? { idempotencyKey: rec.idempotencyKey }
                : {}),
              outcome,
              executedAt: rec.executedAt,
              receipt,
            })
          }
        }
      }
    } catch (err) {
      this.logError(
        `Failed to read Instagram write proposal ledger from ${this.filePath}`,
        err
      )
    }
  }

  private flush(): void {
    try {
      fs.mkdirSync(path.dirname(this.filePath), {
        recursive: true,
        mode: 0o700,
      })
      const tmp = `${this.filePath}.${randomUUID()}.tmp`
      fs.writeFileSync(
        tmp,
        JSON.stringify(Array.from(this.cache.values()), null, 2),
        { encoding: "utf8", mode: 0o600, flag: "wx" }
      )
      fs.renameSync(tmp, this.filePath)
    } catch (err) {
      this.logError(
        `Failed to persist Instagram write proposal ledger to ${this.filePath}`,
        err
      )
    }
  }

  get(proposalId: string): InstagramWriteLedgerEntry | null {
    this.ensureLoaded()
    return this.cache.get(proposalId) ?? null
  }

  findByIdempotencyKey(
    idempotencyKey: string
  ): InstagramWriteLedgerEntry | null {
    this.ensureLoaded()
    const trimmed = idempotencyKey.trim()
    if (!trimmed) return null
    let confirmedMatch: InstagramWriteLedgerEntry | null = null
    for (const entry of this.cache.values()) {
      if (entry.idempotencyKey !== trimmed) continue
      if (entry.outcome === "uncertain") return entry
      confirmedMatch = entry
    }
    return confirmedMatch
  }

  record(entry: InstagramWriteLedgerEntry): void {
    this.ensureLoaded()
    this.cache.set(entry.proposalId, {
      proposalId: entry.proposalId,
      ...(entry.idempotencyKey &&
      IDEMPOTENCY_KEY_REGEX.test(entry.idempotencyKey)
        ? { idempotencyKey: entry.idempotencyKey }
        : {}),
      outcome: entry.outcome,
      executedAt: entry.executedAt,
      receipt: sanitizeReceipt(
        entry.receipt as unknown as Record<string, unknown>
      ),
    })
    if (this.cache.size > LEDGER_MAX_ENTRIES) {
      for (const [key, existing] of this.cache) {
        if (this.cache.size <= LEDGER_MAX_ENTRIES) break
        if (key !== entry.proposalId && existing.outcome !== "uncertain") {
          this.cache.delete(key)
        }
      }
    }
    this.flush()
  }

  remove(proposalId: string): void {
    this.ensureLoaded()
    if (!this.cache.delete(proposalId)) return
    this.flush()
  }
}

export interface InstagramPublisherLike {
  publishPost(
    input: InstagramPublishPostInput
  ): Promise<InstagramPublishPostResult>
  /** Instagram-held scheduling (`instagram_native_schedule`). Optional. */
  scheduleNative?(
    input: InstagramNativeScheduleInput
  ): Promise<InstagramNativeScheduleResult>
}

export interface InstagramWriteServiceOptions {
  readonly authManager: Pick<
    InstagramLocalSessionManager,
    | "status"
    | "getSessionPolicy"
    | "verifyWriteAuthorization"
    | "getAbortSignal"
    | "isStopped"
  >
  readonly publisher: InstagramPublisherLike
  readonly confirmWriteAction?: (
    summary: InstagramWriteConfirmationSummary
  ) => Promise<boolean>
  readonly ledger?: InstagramWriteProposalLedger
  readonly scheduleStore?: InstagramScheduleStore
  readonly allowedMediaRoots?: readonly string[]
  readonly stagedArtifactsDir?: string
  readonly fetchFn?: typeof fetch
  readonly initialFeatureEnabled?: boolean
  readonly onScheduleChange?: (
    posts: readonly InstagramScheduledPostSummary[]
  ) => void
  readonly logError?: (message: string, error?: unknown) => void
  readonly now?: () => number
}

const PRE_DISPATCH_ERRORS = new Set<InstagramWriteServiceErrorCode>([
  "approval_required",
  "not_connected",
  "stopped",
  "unavailable",
  "disallowed_host",
  "user_presence_denied",
  "user_presence_unavailable",
  "invalid_request",
  "session_expired",
  "account_mismatch",
  "feature_disabled",
  "browser_unavailable",
  "schedule_not_found",
])

function formatConfirmDetail(
  summary: InstagramWriteConfirmationSummary
): string {
  const lines: string[] = []
  if (summary.accountUsername) {
    lines.push(`Account: @${summary.accountUsername.replace(/^@/, "")}`)
  }
  if (summary.action === "cancel_scheduled_post") {
    if (summary.scheduledPostId) {
      lines.push(`Scheduled post ID: ${summary.scheduledPostId}`)
    }
    if (summary.caption) {
      lines.push("", summary.caption)
    }
    return lines.join("\n")
  }
  const kindLabel = summary.isCarousel
    ? `Carousel (${summary.mediaCount} images)`
    : "Single image"
  lines.push(`Format: ${kindLabel}`)
  if (summary.mediaNames.length > 0) {
    lines.push(`Files: ${summary.mediaNames.join(", ")}`)
  }
  if (summary.scheduledFor) {
    lines.push(
      `Scheduled for: ${summary.scheduledFor}${summary.timezone ? ` (${summary.timezone})` : ""}`
    )
  }
  if (summary.location) {
    lines.push(`Location: ${summary.location}`)
  }
  if (summary.caption) {
    lines.push("", summary.caption)
  }
  return lines.join("\n")
}

function confirmLabelsForAction(action: InstagramWriteActionType): {
  title: string
  message: string
  button: string
} {
  switch (action) {
    case "create_post":
      return {
        title: "Confirm Instagram Post",
        message:
          "Publish this post to Instagram through your local Ditto Desktop Chrome session?",
        button: "Post",
      }
    case "schedule_post":
      return {
        title: "Confirm Scheduled Instagram Post",
        message:
          "Schedule this Instagram post to publish from your local Ditto Desktop Chrome session?",
        button: "Schedule",
      }
    case "cancel_scheduled_post":
      return {
        title: "Cancel Scheduled Instagram Post",
        message: "Cancel this scheduled Instagram post?",
        button: "Cancel Post",
      }
  }
}

export class InstagramWriteService {
  private readonly authManager: InstagramWriteServiceOptions["authManager"]
  private readonly publisher: InstagramPublisherLike
  private readonly confirmWriteAction?: InstagramWriteServiceOptions["confirmWriteAction"]
  private readonly ledger: InstagramWriteProposalLedger
  private readonly scheduleStore: InstagramScheduleStore
  private readonly allowedMediaRoots: readonly string[]
  private readonly stagedArtifactsDir: string | null
  private readonly fetchFn: typeof fetch
  private readonly onScheduleChange?: (
    posts: readonly InstagramScheduledPostSummary[]
  ) => void
  private readonly logError: (message: string, error?: unknown) => void
  private readonly now: () => number

  private readonly inFlightProposals = new Set<string>()
  private readonly inFlightIdempotencyKeys = new Set<string>()
  private readonly publishingScheduleIds = new Set<string>()
  private readonly pendingStatusWrites = new Map<
    string,
    InstagramScheduledPostRecord
  >()
  private readonly userPickedPaths = new Set<string>()
  private nextTimer: ReturnType<typeof setTimeout> | null = null
  private disposed = false
  private sessionGeneration = 0
  private featureEnabled: boolean
  private nativeScheduleEnabled = false

  constructor(options: InstagramWriteServiceOptions) {
    this.authManager = options.authManager
    this.publisher = options.publisher
    this.confirmWriteAction = options.confirmWriteAction
    this.ledger = options.ledger ?? new MemoryInstagramWriteProposalLedger()
    this.scheduleStore =
      options.scheduleStore ?? new MemoryInstagramScheduleStore()
    this.allowedMediaRoots = options.allowedMediaRoots ?? []
    this.stagedArtifactsDir =
      options.stagedArtifactsDir ??
      (this.allowedMediaRoots[0]
        ? path.join(this.allowedMediaRoots[0], "staged-artifacts")
        : null)
    this.fetchFn = options.fetchFn ?? fetch
    this.featureEnabled = options.initialFeatureEnabled ?? true
    this.onScheduleChange = options.onScheduleChange
    this.logError = options.logError ?? (() => undefined)
    this.now = options.now ?? (() => Date.now())
  }

  isFeatureEnabled(): boolean {
    return this.featureEnabled
  }

  /**
   * Kill-switch control synced from resolved feature flags
   * (`instagram_local_auth && instagram_write_tools`). When false or
   * unresolved, the scheduler pauses immediately and never fires due posts.
   * When re-enabled, any overdue scheduled posts past `MISSED_GRACE_WINDOW_MS`
   * are marked `missed` before arming timers so stale posts never burst out.
   */
  /**
   * Main-process-verified `instagram_native_schedule`. When on, new schedules
   * first ask Instagram to hold the post and fall back to this computer's
   * scheduler only when Instagram created nothing.
   */
  setNativeScheduleEnabled(enabled: boolean): void {
    this.nativeScheduleEnabled = enabled === true
  }

  isNativeScheduleEnabled(): boolean {
    return this.nativeScheduleEnabled
  }

  setFeatureEnabled(enabled: boolean): void {
    const next = enabled === true
    if (this.featureEnabled === next) return
    this.featureEnabled = next
    if (!next) {
      this.stopScheduler()
    } else if (!this.disposed) {
      const { hadPersistenceFailure } = this.reconcileOverdueScheduledPosts()
      this.armNextTimer(hadPersistenceFailure ? 60_000 : 0)
    }
  }

  /**
   * Called on OS wake (`powerMonitor` `resume`) so wall-clock overdue posts are
   * immediately classified against `MISSED_GRACE_WINDOW_MS` and upcoming timers
   * are re-armed cleanly.
   */
  handleSystemResume(): void {
    if (this.disposed) return
    const { hadPersistenceFailure } = this.reconcileOverdueScheduledPosts()
    this.armNextTimer(hadPersistenceFailure ? 60_000 : 0)
  }

  private persistRecordOrDefer(
    record: InstagramScheduledPostRecord,
    context: string
  ): boolean {
    try {
      this.scheduleStore.upsert(record)
      this.pendingStatusWrites.delete(record.id)
      return true
    } catch (persistErr) {
      this.pendingStatusWrites.set(record.id, record)
      this.logError(context, persistErr)
      return false
    }
  }

  private flushPendingStatusWrites(options: { emit?: boolean } = {}): {
    flushedAny: boolean
    hadFailure: boolean
  } {
    let flushedAny = false
    let hadFailure = false
    for (const [id, pending] of Array.from(
      this.pendingStatusWrites.entries()
    )) {
      try {
        this.scheduleStore.upsert(pending)
        this.pendingStatusWrites.delete(id)
        flushedAny = true
      } catch (persistErr) {
        hadFailure = true
        this.logError(
          `Retry failed to persist ${pending.status} status for scheduled Instagram post ${id}`,
          persistErr
        )
      }
    }
    if (flushedAny && options.emit !== false) {
      this.emitScheduleChange()
    }
    return { flushedAny, hadFailure }
  }

  /**
   * Marks any `scheduled` post older than `MISSED_GRACE_WINDOW_MS` as `missed`
   * without touching in-flight `publishing` records. Shared by startup
   * recovery, feature re-enable, OS resume, and `runDueScheduledPosts`.
   */
  private reconcileOverdueScheduledPosts(): {
    changed: boolean
    hadPersistenceFailure: boolean
  } {
    const flushRes = this.flushPendingStatusWrites({ emit: false })
    const nowMs = this.now()
    let changed = flushRes.flushedAny
    let hadPersistenceFailure = flushRes.hadFailure
    for (const rec of this.scheduleStore.list()) {
      if (rec.status !== "scheduled") continue
      if (
        this.publishingScheduleIds.has(rec.id) ||
        this.pendingStatusWrites.has(rec.id)
      ) {
        continue
      }
      const dueMs = Date.parse(rec.scheduledFor)
      if (!Number.isFinite(dueMs)) continue
      if (nowMs - dueMs > MISSED_GRACE_WINDOW_MS) {
        const ok = this.persistRecordOrDefer(
          {
            ...rec,
            status: "missed",
            updatedAt: new Date(nowMs).toISOString(),
            errorMessage:
              "Scheduled time passed while Ditto Desktop was closed or paused. Click Publish now or Cancel.",
          },
          `Failed to persist missed status for Instagram post ${rec.id}`
        )
        if (ok) changed = true
        else hadPersistenceFailure = true
      }
    }
    if (changed) {
      this.emitScheduleChange()
    }
    return { changed, hadPersistenceFailure }
  }

  /**
   * Registers an explicit native-dialog-picked file path so the user can pick
   * an image anywhere on disk without widening `allowedMediaRoots` to sibling
   * files in the same directory.
   */
  allowPickedPath(filePath: string): void {
    try {
      const info = fs.lstatSync(filePath)
      if (info.isSymbolicLink() || !info.isFile()) return
      this.userPickedPaths.add(fs.realpathSync(filePath))
    } catch {
      // Ignore unreadable/non-existent picked path.
    }
  }

  /**
   * Initializes the durable local scheduler on startup: marks overdue posts
   * older than the grace window as `missed` and arms the timer for the next due
   * post.
   */
  startScheduler(): void {
    if (this.disposed) return
    const nowMs = this.now()
    let changed = false
    let hadPersistenceFailure = false
    for (const rec of this.scheduleStore.list()) {
      if (rec.status === "publishing") {
        // App quit/crashed mid-publish; mark uncertain (NOT one-click retriable)
        // so the user checks Instagram before attempting another post.
        const ok = this.persistRecordOrDefer(
          {
            ...rec,
            status: "uncertain",
            updatedAt: new Date(nowMs).toISOString(),
            errorMessage:
              "Ditto Desktop closed while publishing this scheduled post. Check Instagram before retrying — it may already be published.",
          },
          `Failed to persist startup recovery for Instagram post ${rec.id}`
        )
        if (ok) changed = true
        else hadPersistenceFailure = true
      }
    }
    const overdue = this.reconcileOverdueScheduledPosts()
    if (changed && !overdue.changed) {
      this.emitScheduleChange()
    }
    this.armNextTimer(
      hadPersistenceFailure || overdue.hadPersistenceFailure ? 60_000 : 0
    )
  }

  stopScheduler(): void {
    if (this.nextTimer !== null) {
      clearTimeout(this.nextTimer)
      this.nextTimer = null
    }
  }

  shutdown(): void {
    this.disposed = true
    this.stopScheduler()
  }

  clearForSignOut(): void {
    this.sessionGeneration += 1
    this.stopScheduler()
    this.scheduleStore.clearAll()
    this.pendingStatusWrites.clear()
    this.userPickedPaths.clear()
    if (this.stagedArtifactsDir) {
      try {
        fs.rmSync(this.stagedArtifactsDir, { recursive: true, force: true })
      } catch {
        // Best-effort cleanup of staged artifact images on sign-out.
      }
    }
    this.emitScheduleChange()
  }

  private emitScheduleChange(): void {
    try {
      this.onScheduleChange?.(this.listScheduledPosts())
    } catch {
      // Never throw from schedule listeners.
    }
  }

  listScheduledPosts(): InstagramScheduledPostSummary[] {
    return this.scheduleStore.list().map(toScheduledPostSummary)
  }

  getProposalStatus(proposalId: string): InstagramWriteProposalStatus {
    const trimmed = proposalId.trim()
    if (!trimmed || !PROPOSAL_ID_REGEX.test(trimmed)) {
      return { proposalId: trimmed, executed: false, outcome: "pending" }
    }
    if (this.inFlightProposals.has(trimmed)) {
      return { proposalId: trimmed, executed: false, outcome: "in_flight" }
    }
    const existing = this.ledger.get(trimmed)
    if (!existing) {
      return { proposalId: trimmed, executed: false, outcome: "pending" }
    }
    return {
      proposalId: trimmed,
      executed: existing.outcome === "confirmed",
      outcome: existing.outcome,
      receipt: existing.receipt,
      executedAt: existing.executedAt,
    }
  }

  private armNextTimer(minDelayMs = 0): void {
    this.stopScheduler()
    if (this.disposed || this.authManager.isStopped()) {
      return
    }
    // Even if feature flags are off, keep retrying deferred status writes
    // (without ever publishing) so failed recovery transitions settle cleanly.
    const hasPendingWrites = this.pendingStatusWrites.size > 0
    if (!this.featureEnabled && !hasPendingWrites) {
      return
    }
    const nowMs = this.now()
    let earliestDue: number | null = null
    if (this.featureEnabled) {
      for (const rec of this.scheduleStore.list()) {
        if (rec.status !== "scheduled" || this.pendingStatusWrites.has(rec.id))
          continue
        const dueMs = Date.parse(rec.scheduledFor)
        if (!Number.isFinite(dueMs)) continue
        if (earliestDue === null || dueMs < earliestDue) {
          earliestDue = dueMs
        }
      }
    }
    if (earliestDue === null && !hasPendingWrites) return
    const nextDueDelay =
      earliestDue !== null
        ? Math.max(0, Math.min(earliestDue - nowMs, MAX_TIMEOUT_CHUNK_MS))
        : 60_000
    const delayMs = Math.max(
      minDelayMs,
      hasPendingWrites ? Math.min(nextDueDelay, 60_000) : nextDueDelay
    )
    this.nextTimer = setTimeout(() => {
      this.nextTimer = null
      void this.runDueScheduledPosts().catch((err) => {
        this.logError("Scheduled Instagram timer tick failed", err)
        this.armNextTimer(60_000)
      })
    }, delayMs)
    this.nextTimer.unref?.()
  }

  async runDueScheduledPosts(): Promise<void> {
    if (this.disposed || this.authManager.isStopped()) {
      return
    }
    const overdue = this.reconcileOverdueScheduledPosts()
    if (!this.featureEnabled) {
      this.armNextTimer(overdue.hadPersistenceFailure ? 60_000 : 0)
      return
    }
    const nowMs = this.now()
    const due = this.scheduleStore.list().filter((rec) => {
      if (rec.status !== "scheduled") return false
      if (
        this.publishingScheduleIds.has(rec.id) ||
        this.pendingStatusWrites.has(rec.id)
      ) {
        return false
      }
      const dueMs = Date.parse(rec.scheduledFor)
      return (
        Number.isFinite(dueMs) &&
        dueMs <= nowMs &&
        nowMs - dueMs <= MISSED_GRACE_WINDOW_MS
      )
    })
    let hadError = overdue.hadPersistenceFailure
    try {
      for (const rec of due) {
        if (
          this.disposed ||
          !this.featureEnabled ||
          this.authManager.isStopped()
        ) {
          break
        }
        try {
          await this.executeScheduledRecord(rec, { isManualTrigger: false })
        } catch (err) {
          hadError = true
          this.logError(
            `Unexpected scheduler error for Instagram post ${rec.id}`,
            err
          )
        }
      }
    } finally {
      this.armNextTimer(
        hadError || this.pendingStatusWrites.size > 0 ? 60_000 : 0
      )
    }
  }

  async publishScheduledNow(
    scheduleId: string
  ): Promise<InstagramScheduledPostSummary> {
    if (!this.featureEnabled) {
      throw new InstagramWriteServiceError(
        "feature_disabled",
        "Instagram local posting is currently disabled.",
        true
      )
    }
    const trimmed = scheduleId.trim()
    const rec = this.scheduleStore.get(trimmed)
    if (!rec) {
      throw new InstagramWriteServiceError(
        "schedule_not_found",
        "Scheduled Instagram post not found.",
        true
      )
    }
    if (rec.status === "uncertain") {
      throw new InstagramWriteServiceError(
        "outcome_uncertain",
        "This post may already have been published on Instagram. Check Instagram directly before retrying, then cancel/dismiss this entry.",
        true
      )
    }
    if (
      rec.status !== "scheduled" &&
      rec.status !== "missed" &&
      rec.status !== "failed"
    ) {
      throw new InstagramWriteServiceError(
        "already_executed",
        `Scheduled post is already ${rec.status}.`,
        true
      )
    }
    const userApproved = await this.authorizeInMainProcess({
      action: "create_post",
      accountUsername: rec.accountUsername,
      caption: rec.caption,
      location: rec.location,
      mediaCount: rec.mediaFiles.length,
      mediaNames: rec.mediaFiles.map((m) => m.fileName),
      isCarousel: rec.isCarousel,
    })
    await this.authManager.verifyWriteAuthorization({
      userApproved,
      presenceReason: "publish scheduled Instagram post now",
    })
    const updated = await this.executeScheduledRecord(rec, {
      isManualTrigger: true,
    })
    this.armNextTimer()
    return toScheduledPostSummary(updated)
  }

  async cancelScheduledPost(
    scheduleId: string,
    options: { skipConfirm?: boolean } = {}
  ): Promise<InstagramScheduledPostSummary> {
    const trimmed = scheduleId.trim()
    const rec = this.scheduleStore.get(trimmed)
    if (!rec) {
      throw new InstagramWriteServiceError(
        "schedule_not_found",
        "Scheduled Instagram post not found.",
        true
      )
    }
    if (rec.status === "published") {
      throw new InstagramWriteServiceError(
        "already_executed",
        "This Instagram post was already published.",
        true
      )
    }
    if (rec.status === "scheduled_on_instagram") {
      throw new InstagramWriteServiceError(
        "already_executed",
        "Instagram is holding this post. Cancel it from your scheduled content in the Instagram app.",
        true
      )
    }
    if (!options.skipConfirm) {
      await this.authorizeInMainProcess(
        {
          action: "cancel_scheduled_post",
          accountUsername: rec.accountUsername,
          caption: rec.caption,
          mediaCount: rec.mediaFiles.length,
          mediaNames: rec.mediaFiles.map((m) => m.fileName),
          isCarousel: rec.isCarousel,
          scheduledPostId: rec.id,
        },
        { allowDisconnected: true }
      )
    }
    this.flushPendingStatusWrites()
    const current =
      this.pendingStatusWrites.get(rec.id) ?? this.scheduleStore.get(rec.id)
    if (!current) {
      throw new InstagramWriteServiceError(
        "schedule_not_found",
        "Scheduled Instagram post not found.",
        true
      )
    }
    if (current.status === "published") {
      throw new InstagramWriteServiceError(
        "already_executed",
        "This Instagram post was already published.",
        true
      )
    }
    if (
      current.status === "publishing" ||
      this.publishingScheduleIds.has(rec.id)
    ) {
      throw new InstagramWriteServiceError(
        "already_executed",
        "This scheduled Instagram post is currently publishing; wait for it to finish before cancelling.",
        true
      )
    }
    const updated: InstagramScheduledPostRecord = {
      ...current,
      status: "cancelled",
      updatedAt: new Date(this.now()).toISOString(),
    }
    this.scheduleStore.upsert(updated)
    this.pendingStatusWrites.delete(current.id)
    this.scheduleStore.cleanupStagedMedia(current.id)
    this.emitScheduleChange()
    this.armNextTimer()
    return toScheduledPostSummary(updated)
  }

  private async executeScheduledRecord(
    rec: InstagramScheduledPostRecord,
    opts: { isManualTrigger: boolean }
  ): Promise<InstagramScheduledPostRecord> {
    const generation = this.sessionGeneration
    if (this.publishingScheduleIds.has(rec.id)) {
      return this.scheduleStore.get(rec.id) ?? rec
    }
    this.publishingScheduleIds.add(rec.id)
    const fresh = this.scheduleStore.get(rec.id)
    if (
      !fresh ||
      (fresh.status !== "scheduled" &&
        fresh.status !== "missed" &&
        fresh.status !== "failed")
    ) {
      this.publishingScheduleIds.delete(rec.id)
      return fresh ?? rec
    }
    rec = fresh
    const nowIso = () => new Date(this.now()).toISOString()
    let shareDispatched = false

    try {
      // Re-verify staged media SHA-256 before publishing.
      for (const item of rec.mediaFiles) {
        verifyStagedImageIntegrity(item)
      }

      const expectedUsername =
        rec.accountUsername || this.authManager.status().account?.username || ""
      if (!expectedUsername) {
        throw new InstagramWriteServiceError(
          "account_mismatch",
          "Could not verify which Instagram account this scheduled post was approved for. Reconnect Instagram before retrying.",
          true
        )
      }

      // Check session still connected & enforce optional Touch ID.
      const { signal } = await this.authManager.verifyWriteAuthorization({
        // Scheduled posts were explicitly approved by the user when scheduled
        // (or right now when manually triggered).
        userApproved: true,
        presenceReason: "publish scheduled Instagram post",
        skipPresencePrompt: opts.isManualTrigger,
      })

      if (this.sessionGeneration !== generation || this.disposed) {
        return rec
      }

      const publishing: InstagramScheduledPostRecord = {
        ...rec,
        status: "publishing",
        updatedAt: nowIso(),
        errorMessage: undefined,
      }
      this.scheduleStore.upsert(publishing)
      this.emitScheduleChange()

      const result = await this.publisher.publishPost({
        mediaPaths: rec.mediaFiles.map((m) => m.path),
        caption: rec.caption,
        altTexts: rec.mediaFiles.map((m) => m.altText),
        location: rec.location,
        expectedUsername,
        onBeforeShareClick: () => {
          shareDispatched = true
        },
        onShareNotClicked: () => {
          shareDispatched = false
        },
        signal,
      })

      const published: InstagramScheduledPostRecord = {
        ...publishing,
        status: "published",
        updatedAt: nowIso(),
        publishedAt: result.publishedAt,
        ...(result.postId ? { postId: result.postId } : {}),
        ...(result.postUrl ? { postUrl: result.postUrl } : {}),
      }
      if (this.sessionGeneration !== generation) {
        return published
      }
      // Post is already live on Instagram: if persisting `published` fails,
      // defer the status write (and block re-publish) so it settles on a
      // later tick without ever double-posting.
      this.persistRecordOrDefer(
        published,
        `Failed to persist published status for scheduled Instagram post ${rec.id}`
      )
      this.scheduleStore.cleanupStagedMedia(rec.id)
      this.emitScheduleChange()
      return published
    } catch (err) {
      const isUncertain =
        shareDispatched ||
        (err instanceof InstagramCdpError && err.code === "share_timeout")
      const message =
        err instanceof Error
          ? err.message
          : "Could not publish scheduled Instagram post."
      const nextStatus = isUncertain ? "uncertain" : "failed"
      const failed: InstagramScheduledPostRecord = {
        ...rec,
        status: nextStatus,
        updatedAt: nowIso(),
        errorMessage: isUncertain
          ? `${message} Check Instagram directly before trying again.`
          : message,
      }
      if (this.sessionGeneration === generation) {
        this.persistRecordOrDefer(
          failed,
          `Failed to persist ${nextStatus} status for scheduled Instagram post ${rec.id}`
        )
        this.emitScheduleChange()
      }
      if (opts.isManualTrigger) {
        throw isUncertain
          ? new InstagramWriteServiceError(
              "outcome_uncertain",
              failed.errorMessage ?? message,
              false
            )
          : this.mapError(err)
      }
      if (this.sessionGeneration === generation) {
        this.logError(`Scheduled Instagram post ${rec.id} ${nextStatus}`, err)
      }
      return failed
    } finally {
      this.publishingScheduleIds.delete(rec.id)
    }
  }

  /**
   * Asks Instagram to hold a just-approved schedule
   * (`instagram_native_schedule`). `record` is already persisted as
   * `publishing`. Only an outcome where Instagram created nothing falls back
   * to this computer's scheduler; an unconfirmed configure is never retried.
   */
  private async scheduleOnInstagram(
    record: InstagramScheduledPostRecord,
    ctx: {
      readonly scheduledMs: number
      readonly expectedUsername: string
      readonly signal: AbortSignal
      readonly markDispatched: () => void
    }
  ): Promise<InstagramWriteReceipt> {
    const generation = this.sessionGeneration
    const base = {
      action: "schedule_post" as const,
      scheduledPostId: record.id,
      scheduledFor: record.scheduledFor,
      mediaCount: record.mediaFiles.length,
      isCarousel: record.isCarousel,
    }
    const settle = (
      patch: Partial<InstagramScheduledPostRecord>,
      options: { cleanupMedia?: boolean } = {}
    ): void => {
      // Ditto sign-out cleared the store mid-call; do not resurrect it.
      if (generation !== this.sessionGeneration) return
      const { errorMessage: _drop, ...rest } = record
      this.persistRecordOrDefer(
        {
          ...rest,
          ...patch,
          updatedAt: new Date(this.now()).toISOString(),
        },
        `Failed to persist Instagram-held schedule status for ${record.id}`
      )
      if (options.cleanupMedia) {
        this.scheduleStore.cleanupStagedMedia(record.id)
      }
      this.emitScheduleChange()
    }

    let dispatched = false
    let result: InstagramNativeScheduleResult
    this.publishingScheduleIds.add(record.id)
    try {
      result = await this.publisher.scheduleNative!({
        media: record.mediaFiles.map((m) => ({
          path: m.path,
          mimeType: m.mimeType,
        })),
        caption: record.caption,
        scheduledForMs: ctx.scheduledMs,
        expectedUsername: ctx.expectedUsername,
        signal: ctx.signal,
        onBeforeConfigure: () => {
          dispatched = true
          ctx.markDispatched()
        },
      })
    } catch (err) {
      if (dispatched) {
        result = { outcome: "uncertain" }
      } else {
        const mapped = this.mapError(err)
        if (
          mapped.code === "cancelled" ||
          mapped.code === "stopped" ||
          mapped.code === "session_expired" ||
          mapped.code === "account_mismatch" ||
          mapped.code === "not_connected"
        ) {
          // Nothing reached Instagram, and a local schedule would hit the
          // same problem at publish time. Tell the person now.
          settle(
            { status: "cancelled", errorMessage: mapped.message },
            { cleanupMedia: true }
          )
          throw mapped
        }
        this.logError(
          `Instagram-held scheduling unavailable for ${record.id}; scheduling on this computer`,
          err
        )
        result = { outcome: "not_created", reason: mapped.code }
      }
    } finally {
      this.publishingScheduleIds.delete(record.id)
    }

    switch (result.outcome) {
      case "scheduled":
        settle(
          {
            status: "scheduled_on_instagram",
            ...(result.mediaId ? { postId: result.mediaId } : {}),
            ...(result.postUrl ? { postUrl: result.postUrl } : {}),
          },
          { cleanupMedia: true }
        )
        return {
          ...base,
          heldBy: "instagram",
          ...(result.mediaId ? { postId: result.mediaId } : {}),
          ...(result.postUrl ? { postUrl: result.postUrl } : {}),
        }
      case "published_immediately": {
        const publishedAt = new Date(this.now()).toISOString()
        settle(
          {
            status: "published",
            publishedAt,
            ...(result.mediaId ? { postId: result.mediaId } : {}),
            ...(result.postUrl ? { postUrl: result.postUrl } : {}),
            errorMessage:
              "Instagram published this post right away instead of holding it until the scheduled time.",
          },
          { cleanupMedia: true }
        )
        return {
          ...base,
          heldBy: "instagram",
          publishedNow: true,
          ...(result.mediaId ? { postId: result.mediaId } : {}),
          ...(result.postUrl ? { postUrl: result.postUrl } : {}),
        }
      }
      case "not_created":
        if (generation !== this.sessionGeneration) {
          // Sign-out cleared the store mid-call; no local schedule remains.
          throw new InstagramWriteServiceError(
            "cancelled",
            "Signing out of Ditto cancelled this schedule before it was saved.",
            // Instagram created nothing, so the proposal may be approved again.
            true
          )
        }
        settle({ status: "scheduled" })
        this.armNextTimer()
        return { ...base, heldBy: "this_computer" }
      case "uncertain": {
        const message =
          "Ditto asked Instagram to hold this post but could not confirm it. Check your scheduled content in the Instagram app before trying again."
        settle({ status: "uncertain", errorMessage: message })
        throw new InstagramWriteServiceError("outcome_uncertain", message)
      }
    }
  }

  private async authorizeInMainProcess(
    summary: InstagramWriteConfirmationSummary,
    options: { allowDisconnected?: boolean } = {}
  ): Promise<boolean> {
    const status = this.authManager.status()
    if (!options.allowDisconnected && !status.connected) {
      throw new InstagramWriteServiceError(
        "not_connected",
        "Connect your Instagram account in Ditto Desktop first.",
        true
      )
    }
    const policy = this.authManager.getSessionPolicy()
    if (policy.writeApprovalMode === "allow_autonomous") {
      return false
    }
    if (!this.confirmWriteAction) {
      throw new InstagramWriteServiceError(
        "approval_required",
        "Native Instagram confirmation is required under always_ask mode.",
        true
      )
    }
    let confirmed = false
    try {
      confirmed = await this.confirmWriteAction({
        ...summary,
        // Prefer the account recorded on the specific action (e.g. scheduled
        // post) over the currently connected profile so the dialog always
        // matches the account enforced by the driver.
        accountUsername: summary.accountUsername ?? status.account?.username,
      })
    } catch {
      confirmed = false
    }
    if (!confirmed) {
      throw new InstagramWriteServiceError(
        "approval_required",
        "Instagram action was cancelled — nothing was posted or scheduled.",
        true
      )
    }
    return true
  }

  private mapError(err: unknown): InstagramWriteServiceError {
    if (err instanceof InstagramWriteServiceError) return err
    if (err instanceof InstagramLocalAuthError) {
      return new InstagramWriteServiceError(
        err.code,
        err.message,
        PRE_DISPATCH_ERRORS.has(err.code)
      )
    }
    if (err instanceof InstagramCdpError) {
      const codeMap: Record<string, InstagramWriteServiceErrorCode> = {
        disallowed_host: "disallowed_host",
        session_expired: "session_expired",
        account_mismatch: "account_mismatch",
        not_connected: "not_connected",
        browser_unavailable: "browser_unavailable",
        composer_unavailable: "composer_unavailable",
        upload_failed: "upload_failed",
        cancelled: "cancelled",
        share_timeout: "outcome_uncertain",
      }
      const mapped = codeMap[err.code] ?? "failed"
      return new InstagramWriteServiceError(
        mapped,
        err.message,
        PRE_DISPATCH_ERRORS.has(mapped)
      )
    }
    return new InstagramWriteServiceError(
      "failed",
      err instanceof Error
        ? err.message
        : "Could not complete Instagram action."
    )
  }

  private validateMediaList(
    mediaFiles?: readonly InstagramWriteMediaInput[]
  ): { validated: ValidatedLocalImage; altText?: string }[] {
    if (!Array.isArray(mediaFiles) || mediaFiles.length === 0) {
      throw new InstagramWriteServiceError(
        "invalid_request",
        "Attach at least 1 image (or 2–10 images for a carousel) before posting to Instagram.",
        true
      )
    }
    if (mediaFiles.length > INSTAGRAM_MAX_CAROUSEL_ITEMS) {
      throw new InstagramWriteServiceError(
        "invalid_request",
        `Instagram carousels support at most ${INSTAGRAM_MAX_CAROUSEL_ITEMS} images.`,
        true
      )
    }
    const out: { validated: ValidatedLocalImage; altText?: string }[] = []
    for (const item of mediaFiles) {
      try {
        const validated = validateConfinedLocalImage(
          item.filePath,
          this.allowedMediaRoots,
          this.userPickedPaths
        )
        out.push({
          validated,
          ...(item.altText?.trim() ? { altText: item.altText.trim() } : {}),
        })
      } catch (err) {
        throw new InstagramWriteServiceError(
          "invalid_request",
          err instanceof Error ? err.message : "Invalid Instagram media file.",
          true
        )
      }
    }
    return out
  }

  async execute(
    request: InstagramWriteExecuteRequest
  ): Promise<InstagramWriteReceipt> {
    if (containsForbiddenInstagramSecretKey(request)) {
      throw new InstagramWriteServiceError(
        "invalid_request",
        "Credentials and cookies must never be passed over IPC; Instagram stays inside Ditto Desktop's local Chrome profile.",
        true
      )
    }

    const proposalId = request.proposalId?.trim() || ""
    if (proposalId && !PROPOSAL_ID_REGEX.test(proposalId)) {
      throw new InstagramWriteServiceError(
        "invalid_request",
        "Invalid proposalId.",
        true
      )
    }
    const rawIdempotencyKey = request.idempotencyKey?.trim() || ""
    if (rawIdempotencyKey && !IDEMPOTENCY_KEY_REGEX.test(rawIdempotencyKey)) {
      throw new InstagramWriteServiceError(
        "invalid_request",
        "Invalid idempotencyKey.",
        true
      )
    }
    const idempotencyKey =
      rawIdempotencyKey || (await this.deriveFallbackIdempotencyKey(request))

    if (proposalId) {
      if (this.inFlightProposals.has(proposalId)) {
        throw new InstagramWriteServiceError(
          "duplicate_in_flight",
          "This Instagram action is already in progress.",
          true
        )
      }
      const prev = this.ledger.get(proposalId)
      if (prev) {
        if (prev.outcome === "confirmed") {
          throw new InstagramWriteServiceError(
            "already_executed",
            "This Instagram action was already completed.",
            true
          )
        }
        throw new InstagramWriteServiceError(
          "outcome_uncertain",
          "This Instagram action was already dispatched and its outcome could not be confirmed. Check Instagram before retrying.",
          true
        )
      }
    }

    if (idempotencyKey) {
      if (this.inFlightIdempotencyKeys.has(idempotencyKey)) {
        throw new InstagramWriteServiceError(
          "duplicate_in_flight",
          "An identical Instagram post is already executing. Wait for it to finish before trying again.",
          true
        )
      }
      const prevByKey = this.ledger.findByIdempotencyKey(idempotencyKey)
      if (prevByKey && (prevByKey.proposalId !== proposalId || !proposalId)) {
        if (prevByKey.outcome === "confirmed") {
          if (rawIdempotencyKey) {
            if (proposalId) {
              this.ledger.record({ ...prevByKey, proposalId })
            }
            throw new InstagramWriteServiceError(
              "already_executed",
              "This Instagram post was already published on an earlier approval card.",
              true
            )
          }
        } else {
          throw new InstagramWriteServiceError(
            "outcome_uncertain",
            "An earlier approval for this Instagram post ended with an unknown outcome. Check Instagram before retrying.",
            true
          )
        }
      }
    }

    if (proposalId) {
      this.inFlightProposals.add(proposalId)
    }
    if (idempotencyKey) {
      this.inFlightIdempotencyKeys.add(idempotencyKey)
    }

    const ledgerProposalId =
      proposalId || rawIdempotencyKey || `fallback-${randomUUID()}`
    let dispatched = false
    try {
      const result = await this.executeInner(
        request,
        () => {
          dispatched = true
          if (ledgerProposalId) {
            this.ledger.record({
              proposalId: ledgerProposalId,
              ...(idempotencyKey ? { idempotencyKey } : {}),
              outcome: "uncertain",
              executedAt: new Date(this.now()).toISOString(),
              receipt: { action: request.action },
            })
          }
        },
        () => {
          // The driver proved Share was never clicked: nothing reached
          // Instagram, so the proposal stays retryable.
          dispatched = false
          if (ledgerProposalId) this.ledger.remove?.(ledgerProposalId)
        }
      )
      if (ledgerProposalId) {
        this.ledger.record({
          proposalId: ledgerProposalId,
          ...(idempotencyKey ? { idempotencyKey } : {}),
          outcome: "confirmed",
          executedAt: new Date(this.now()).toISOString(),
          receipt: result,
        })
      }
      return result
    } catch (err) {
      const mapped = this.mapError(err)
      if (
        dispatched &&
        request.action === "create_post" &&
        mapped.code !== "outcome_uncertain"
      ) {
        // Share may have been clicked. Whatever failed afterwards, the post can
        // be live, so report it as uncertain and keep the ledger entry that
        // blocks a second post. Only the driver's onShareNotClicked proof
        // (releaseDispatch) reopens a create_post for retry.
        throw new InstagramWriteServiceError(
          "outcome_uncertain",
          `${mapped.message} Instagram may already have received this post. Check Instagram before retrying.`
        )
      }
      // Instagram-held scheduling reports its own outcome: an explicit
      // rejection after configure (nothing created) stays retryable.
      if (
        ledgerProposalId &&
        dispatched &&
        request.action !== "create_post" &&
        mapped.explicitRejection
      ) {
        this.ledger.remove?.(ledgerProposalId)
      }
      throw mapped
    } finally {
      if (proposalId) {
        this.inFlightProposals.delete(proposalId)
      }
      if (idempotencyKey) {
        this.inFlightIdempotencyKeys.delete(idempotencyKey)
      }
    }
  }

  private async hashMediaFileForFallbackKey(filePath: string): Promise<string> {
    const trimmed = filePath.trim()
    if (!trimmed) return ""
    try {
      const info = await fs.promises.lstat(trimmed)
      if (
        info.isSymbolicLink() ||
        !info.isFile() ||
        info.size > INSTAGRAM_MAX_IMAGE_BYTES
      ) {
        return `path:${trimmed}`
      }
      const digest = await new Promise<string>((resolve, reject) => {
        const hash = createHash("sha256")
        const stream = fs.createReadStream(trimmed)
        stream.on("data", (chunk) => hash.update(chunk))
        stream.on("error", reject)
        stream.on("end", () => resolve(hash.digest("hex")))
      })
      return `sha256:${digest}`
    } catch {
      return `path:${trimmed}`
    }
  }

  private async deriveFallbackIdempotencyKey(
    request: InstagramWriteExecuteRequest
  ): Promise<string> {
    if (!VALID_ACTIONS.has(request.action)) return ""
    const account = (this.authManager.status().account?.username ?? "")
      .trim()
      .toLowerCase()
    const mediaDigests = await Promise.all(
      (request.mediaFiles ?? []).map((m) =>
        this.hashMediaFileForFallbackKey(m.filePath)
      )
    )
    const payload = JSON.stringify([
      request.action,
      account,
      (request.caption ?? "").trim(),
      (request.location ?? "").trim(),
      (request.scheduledFor ?? "").trim(),
      (request.scheduledPostId ?? "").trim(),
      mediaDigests,
    ])
    return `ig:${createHash("sha256").update(payload).digest("hex").slice(0, 32)}`
  }

  private async executeInner(
    request: InstagramWriteExecuteRequest,
    markDispatched: () => void,
    releaseDispatch: () => void
  ): Promise<InstagramWriteReceipt> {
    if (!VALID_ACTIONS.has(request.action)) {
      throw new InstagramWriteServiceError(
        "invalid_request",
        "Unsupported Instagram action.",
        true
      )
    }

    if (request.action === "cancel_scheduled_post") {
      const id = request.scheduledPostId?.trim() || ""
      if (!id) {
        throw new InstagramWriteServiceError(
          "invalid_request",
          "Missing scheduledPostId to cancel.",
          true
        )
      }
      const cancelled = await this.cancelScheduledPost(id)
      return {
        action: "cancel_scheduled_post",
        scheduledPostId: cancelled.id,
        cancelled: true,
      }
    }

    if (!this.featureEnabled) {
      throw new InstagramWriteServiceError(
        "feature_disabled",
        "Instagram local posting is currently disabled.",
        true
      )
    }

    const expectedUsername = this.authManager.status().account?.username ?? ""
    if (!expectedUsername) {
      throw new InstagramWriteServiceError(
        "not_connected",
        "Connect your Instagram account in Ditto Desktop first.",
        true
      )
    }

    const caption = (request.caption ?? "").trim()
    if (Array.from(caption).length > INSTAGRAM_CAPTION_MAX_LENGTH) {
      throw new InstagramWriteServiceError(
        "invalid_request",
        `Instagram caption exceeds ${INSTAGRAM_CAPTION_MAX_LENGTH} characters.`,
        true
      )
    }
    const location = request.location?.trim() || undefined
    const validatedMedia = this.validateMediaList(request.mediaFiles)
    const isCarousel = validatedMedia.length >= 2

    if (request.action === "schedule_post") {
      const rawTime = (request.scheduledFor ?? "").trim()
      const scheduledMs = Date.parse(rawTime)
      if (!rawTime || !Number.isFinite(scheduledMs)) {
        throw new InstagramWriteServiceError(
          "invalid_request",
          "A valid future ISO-8601 timestamp is required to schedule an Instagram post.",
          true
        )
      }
      const nowMs = this.now()
      if (scheduledMs < nowMs + MIN_SCHEDULE_LEAD_MS) {
        throw new InstagramWriteServiceError(
          "invalid_request",
          "Scheduled time must be at least 1 minute in the future.",
          true
        )
      }
      if (scheduledMs > nowMs + MAX_SCHEDULE_HORIZON_MS) {
        throw new InstagramWriteServiceError(
          "invalid_request",
          "Scheduled time must be within 75 days from now.",
          true
        )
      }
      const scheduledIso = new Date(scheduledMs).toISOString()

      const userApproved = await this.authorizeInMainProcess({
        action: "schedule_post",
        accountUsername: expectedUsername,
        caption,
        location,
        mediaCount: validatedMedia.length,
        mediaNames: validatedMedia.map((m) => m.validated.fileName),
        isCarousel,
        scheduledFor: scheduledIso,
        timezone: request.timezone,
      })
      const verified = await this.authManager.verifyWriteAuthorization({
        userApproved,
        presenceReason: "schedule an Instagram post from Ditto",
      })

      const trimmedProposalId = request.proposalId?.trim()
      if (trimmedProposalId) {
        const existing = this.scheduleStore
          .list()
          .find((post) => post.proposalId === trimmedProposalId)
        if (existing) {
          return {
            action: "schedule_post",
            scheduledPostId: existing.id,
            scheduledFor: existing.scheduledFor,
            mediaCount: existing.mediaFiles.length,
            isCarousel: existing.isCarousel,
          }
        }
      }

      const scheduleId = `ig_sched_${randomUUID().replace(/-/g, "").slice(0, 16)}`
      const staged = this.scheduleStore.stageMediaFiles(
        scheduleId,
        validatedMedia
      )
      const nowIso = new Date(this.now()).toISOString()
      const status = this.authManager.status()
      // A post Instagram holds publishes without Ditto, so it cannot ask for
      // Touch ID at publish time. Keep it on this computer when the person
      // requires presence for every Instagram write.
      const tryNative =
        this.nativeScheduleEnabled &&
        typeof this.publisher.scheduleNative === "function" &&
        !this.authManager.getSessionPolicy().requireUserPresence &&
        scheduledMs >= this.now() + INSTAGRAM_NATIVE_MIN_LEAD_MS
      const record: InstagramScheduledPostRecord = {
        id: scheduleId,
        proposalId: request.proposalId?.trim() || scheduleId,
        // `publishing` while Instagram is asked to hold it: a crash here is
        // recovered as `uncertain` on restart, never as a second attempt.
        status: tryNative ? "publishing" : "scheduled",
        scheduledFor: scheduledIso,
        ...(request.timezone?.trim()
          ? { timezone: request.timezone.trim() }
          : {}),
        caption,
        ...(location ? { location } : {}),
        ...(status.account?.username
          ? { accountUsername: status.account.username }
          : {}),
        mediaFiles: staged,
        isCarousel,
        createdAt: nowIso,
        updatedAt: nowIso,
      }
      this.scheduleStore.upsert(record)
      this.emitScheduleChange()
      if (tryNative) {
        return this.scheduleOnInstagram(record, {
          scheduledMs,
          expectedUsername,
          signal: verified.signal,
          markDispatched,
        })
      }
      this.armNextTimer()
      return {
        action: "schedule_post",
        scheduledPostId: scheduleId,
        scheduledFor: scheduledIso,
        mediaCount: staged.length,
        isCarousel,
        heldBy: "this_computer",
      }
    }

    // Immediate create_post (single image or carousel)
    const userApproved = await this.authorizeInMainProcess({
      action: "create_post",
      accountUsername: expectedUsername,
      caption,
      location,
      mediaCount: validatedMedia.length,
      mediaNames: validatedMedia.map((m) => m.validated.fileName),
      isCarousel,
    })
    const { signal } = await this.authManager.verifyWriteAuthorization({
      userApproved,
      presenceReason: isCarousel
        ? "publish an Instagram carousel from Ditto"
        : "publish an Instagram post from Ditto",
    })

    // The driver marks the proposal dispatched just before it sends the Share
    // click, and releases the mark only when it can prove nothing was clicked.
    // Earlier browser, composer and host failures never mark it, so they stay
    // retryable with their real error instead of locking into "uncertain".
    const published = await this.publisher.publishPost({
      mediaPaths: validatedMedia.map((m) => m.validated.realPath),
      caption,
      altTexts: validatedMedia.map((m) => m.altText),
      location,
      expectedUsername,
      onBeforeShareClick: markDispatched,
      onShareNotClicked: releaseDispatch,
      signal,
    })

    return {
      action: "create_post",
      ...(published.postId ? { postId: published.postId } : {}),
      ...(published.postUrl ? { postUrl: published.postUrl } : {}),
      ...(published.profileUrl ? { profileUrl: published.profileUrl } : {}),
      mediaCount: published.mediaCount,
      isCarousel: published.isCarousel,
    }
  }

  /**
   * Downloads 1 to 10 Ditto artifact images strictly from an allowlisted Ditto
   * API host (/api/v5/agents/{agentId}/artifacts/{artifactId}/content),
   * verifies JPEG/PNG/WebP magic bytes and the 8 MB per-image cap, and stages
   * immutable local copies under `stagedArtifactsDir` inside `allowedMediaRoots`
   * so Ditto Desktop can upload them via CDP without manual file picking.
   */
  async stageArtifactMedia(
    request: InstagramStageArtifactMediaRequest
  ): Promise<InstagramPickedMediaFile[]> {
    if (!this.featureEnabled) {
      throw new InstagramWriteServiceError(
        "feature_disabled",
        "Instagram local posting is currently disabled.",
        true
      )
    }
    if (!this.stagedArtifactsDir) {
      throw new InstagramWriteServiceError(
        "invalid_request",
        "Desktop artifact staging directory is not configured.",
        true
      )
    }
    const token =
      typeof request?.bearerToken === "string" ? request.bearerToken.trim() : ""
    if (!token) {
      throw new InstagramWriteServiceError(
        "unauthorized",
        "Sign in to Ditto to load attached artifact images.",
        true
      )
    }
    const items = Array.isArray(request?.items) ? request.items : []
    if (items.length === 0) {
      throw new InstagramWriteServiceError(
        "invalid_request",
        "At least 1 Ditto artifact image is required.",
        true
      )
    }
    if (items.length > INSTAGRAM_MAX_CAROUSEL_ITEMS) {
      throw new InstagramWriteServiceError(
        "invalid_request",
        `Instagram carousels support at most ${INSTAGRAM_MAX_CAROUSEL_ITEMS} images.`,
        true
      )
    }
    if (containsForbiddenInstagramSecretKey(items)) {
      throw new InstagramWriteServiceError(
        "invalid_request",
        "Credentials and cookies must never be passed in Instagram media requests.",
        true
      )
    }

    const origin = isAllowedDittoFeatureApiOrigin(request.apiBaseUrl ?? "")
    if (!origin) {
      let hostLabel = "(empty)"
      try {
        const parsed = new URL(request.apiBaseUrl ?? "")
        hostLabel =
          parsed.hostname.toLowerCase() ||
          parsed.protocol.replace(/:$/, "") ||
          "(empty)"
      } catch {
        hostLabel = "(invalid)"
      }
      throw new InstagramWriteServiceError(
        "disallowed_host",
        `Refused non-Ditto artifact host: ${hostLabel}`,
        true
      )
    }

    const batchDir = path.join(this.stagedArtifactsDir, randomUUID())
    fs.mkdirSync(batchDir, { recursive: true, mode: 0o700 })
    const staged: InstagramPickedMediaFile[] = []
    try {
      for (let i = 0; i < items.length; i += 1) {
        const item = items[i]
        const agentId =
          typeof item?.agentId === "string" && item.agentId.trim()
            ? item.agentId.trim()
            : "main"
        const artifactId =
          typeof item?.artifactId === "string" ? item.artifactId.trim() : ""
        if (
          !INSTAGRAM_ARTIFACT_SEGMENT_RE.test(agentId) ||
          !INSTAGRAM_ARTIFACT_SEGMENT_RE.test(artifactId) ||
          agentId === "." ||
          agentId === ".." ||
          artifactId === "." ||
          artifactId === ".."
        ) {
          throw new InstagramWriteServiceError(
            "invalid_request",
            "Invalid Ditto artifact identifier.",
            true
          )
        }
        const kg = typeof item?.kg === "string" ? item.kg.trim() : ""
        const downloadUrl = new URL(
          `/api/v5/agents/${encodeURIComponent(agentId)}/artifacts/${encodeURIComponent(artifactId)}/content`,
          origin.origin
        )
        if (kg) {
          downloadUrl.searchParams.set("kg", kg)
        }
        const validatedUrl = assertAllowedInstagramArtifactDownloadUrl(
          downloadUrl.toString()
        )

        const response = await this.fetchFn(validatedUrl.toString(), {
          method: "GET",
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/octet-stream",
          },
          redirect: "error",
          signal: AbortSignal.timeout(20_000),
        })
        if (!response.ok) {
          throw new InstagramWriteServiceError(
            "upload_failed",
            `Could not download attached Ditto image (HTTP ${response.status}).`,
            true
          )
        }

        const bytes = await readBoundedResponseBytes(
          response,
          INSTAGRAM_MAX_IMAGE_BYTES
        )
        const mimeType = detectImageMimeFromMagic(bytes)
        if (!mimeType) {
          throw new InstagramWriteServiceError(
            "invalid_request",
            "Attached Ditto artifact is not a valid JPEG, PNG, or WebP image.",
            true
          )
        }
        const ext =
          mimeType === "image/jpeg"
            ? ".jpg"
            : mimeType === "image/webp"
              ? ".webp"
              : ".png"
        const safeBase = sanitizeStagedArtifactBaseName(
          item?.name || `slide-${i + 1}`
        )
        const destPath = path.join(batchDir, `${i + 1}-${safeBase}${ext}`)
        const tmpPath = `${destPath}.${randomUUID()}.tmp`
        fs.writeFileSync(tmpPath, bytes, { mode: 0o600, flag: "wx" })
        fs.renameSync(tmpPath, destPath)

        const validated = validateConfinedLocalImage(
          destPath,
          this.allowedMediaRoots
        )
        staged.push({
          filePath: validated.realPath,
          fileName: item?.name?.trim() || validated.fileName,
          mimeType: validated.mimeType,
          sizeBytes: validated.sizeBytes,
          ...(item?.altText?.trim() ? { altText: item.altText.trim() } : {}),
          artifactId,
        })
      }
      return staged
    } catch (err) {
      try {
        fs.rmSync(batchDir, { recursive: true, force: true })
      } catch {
        // Ignore cleanup failure after staging error.
      }
      if (err instanceof InstagramWriteServiceError) throw err
      throw new InstagramWriteServiceError(
        "upload_failed",
        err instanceof Error
          ? err.message
          : "Could not stage attached Ditto artifact image.",
        true
      )
    }
  }
}

export type InstagramWriteIpcResult =
  | { ok: true; value: InstagramWriteReceipt }
  | { ok: true; status: InstagramWriteProposalStatus }
  | { ok: true; posts: InstagramScheduledPostSummary[] }
  | { ok: true; post: InstagramScheduledPostSummary }
  | { ok: true; files: InstagramPickedMediaFile[] }
  | { ok: true; enabled: boolean }
  | { ok: false; code: InstagramWriteServiceErrorCode; message?: string }

const ALLOWED_DITTO_API_HOSTS = new Set([
  "api.heyditto.ai",
  "staging-api.heyditto.ai",
])
const PREVIEW_DITTO_API_HOST_RE =
  /^(?:(?:pr|be|br)-\d+-api|staging-api-[1-9]\d*)\.heyditto\.ai$/i
const INSTAGRAM_ARTIFACT_SEGMENT_RE = /^[A-Za-z0-9._:@-]{1,128}$/

export function isAllowedDittoFeatureApiOrigin(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl)
    const host = parsed.hostname.toLowerCase()
    if (
      parsed.protocol === "https:" &&
      (ALLOWED_DITTO_API_HOSTS.has(host) ||
        PREVIEW_DITTO_API_HOST_RE.test(host))
    ) {
      return parsed
    }
    if (
      !app.isPackaged &&
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      (host === "localhost" || host === "127.0.0.1")
    ) {
      return parsed
    }
    return null
  } catch {
    return null
  }
}

/**
 * Strictly validates an artifact image download URL for Ditto Desktop staging.
 * Permits only allowlisted Ditto API hosts and the exact authenticated
 * `/api/v5/agents/{agentId}/artifacts/{artifactId}/content` route, refusing all
 * arbitrary external hosts, spoofed subdomains, non-artifact paths, userinfo,
 * fragments, and empty hosts.
 */
export function assertAllowedInstagramArtifactDownloadUrl(rawUrl: string): URL {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw new InstagramWriteServiceError(
      "disallowed_host",
      "Invalid Ditto artifact download URL.",
      true
    )
  }
  const host = parsed.hostname.toLowerCase()
  const hostLabel = host || parsed.protocol.replace(/:$/, "") || "(empty)"
  const isLocalDev =
    !app.isPackaged && (host === "localhost" || host === "127.0.0.1")
  if (
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.hash !== "" ||
    (!isLocalDev && parsed.port !== "") ||
    !isAllowedDittoFeatureApiOrigin(rawUrl)
  ) {
    throw new InstagramWriteServiceError(
      "disallowed_host",
      `Refused non-Ditto artifact host: ${hostLabel}`,
      true
    )
  }
  const parts = parsed.pathname.replace(/^\/+/, "").split("/")
  if (
    parts.length !== 7 ||
    parts[0] !== "api" ||
    parts[1] !== "v5" ||
    parts[2] !== "agents" ||
    parts[4] !== "artifacts" ||
    parts[6] !== "content"
  ) {
    throw new InstagramWriteServiceError(
      "invalid_request",
      "Refused non-artifact Ditto download path.",
      true
    )
  }
  let agentId = ""
  let artifactId = ""
  try {
    agentId = decodeURIComponent(parts[3])
    artifactId = decodeURIComponent(parts[5])
  } catch {
    throw new InstagramWriteServiceError(
      "invalid_request",
      "Invalid encoding in Ditto artifact download path.",
      true
    )
  }
  if (
    !INSTAGRAM_ARTIFACT_SEGMENT_RE.test(agentId) ||
    !INSTAGRAM_ARTIFACT_SEGMENT_RE.test(artifactId) ||
    agentId === "." ||
    agentId === ".." ||
    artifactId === "." ||
    artifactId === ".." ||
    agentId.includes("/") ||
    artifactId.includes("/")
  ) {
    throw new InstagramWriteServiceError(
      "invalid_request",
      "Invalid Ditto artifact path segment.",
      true
    )
  }
  return parsed
}

function sanitizeStagedArtifactBaseName(raw: string): string {
  const base = path.basename(raw.trim(), path.extname(raw.trim()))
  const clean = base
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64)
  return clean || "image"
}

async function readBoundedResponseBytes(
  response: Response,
  maxBytes: number
): Promise<Buffer> {
  const headerLen = Number(response.headers.get("content-length") ?? "")
  if (Number.isFinite(headerLen) && headerLen > maxBytes) {
    throw new InstagramWriteServiceError(
      "invalid_request",
      "Attached Ditto image exceeds Instagram's 8 MB per-image limit.",
      true
    )
  }
  if (!response.body) {
    const arr = new Uint8Array(await response.arrayBuffer())
    if (arr.byteLength === 0) {
      throw new InstagramWriteServiceError(
        "invalid_request",
        "Attached Ditto image is empty.",
        true
      )
    }
    if (arr.byteLength > maxBytes) {
      throw new InstagramWriteServiceError(
        "invalid_request",
        "Attached Ditto image exceeds Instagram's 8 MB per-image limit.",
        true
      )
    }
    return Buffer.from(arr)
  }
  const reader = response.body.getReader()
  const chunks: Buffer[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value || value.byteLength === 0) continue
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined)
        throw new InstagramWriteServiceError(
          "invalid_request",
          "Attached Ditto image exceeds Instagram's 8 MB per-image limit.",
          true
        )
      }
      chunks.push(Buffer.from(value))
    }
  } finally {
    reader.releaseLock()
  }
  if (total === 0) {
    throw new InstagramWriteServiceError(
      "invalid_request",
      "Attached Ditto image is empty.",
      true
    )
  }
  return Buffer.concat(chunks, total)
}

export interface InstagramCloudFlagState {
  /** `instagram_local_auth && instagram_write_tools`. */
  readonly enabled: boolean
  /** `instagram_native_schedule`, only meaningful when `enabled`. */
  readonly nativeSchedule: boolean
}

const FLAGS_OFF: InstagramCloudFlagState = {
  enabled: false,
  nativeSchedule: false,
}

export async function verifyInstagramCloudFeatureFlags(input: {
  readonly apiBaseUrl?: string
  readonly bearerToken?: string
}): Promise<InstagramCloudFlagState> {
  if (!input.apiBaseUrl || !input.bearerToken?.trim()) return FLAGS_OFF
  const origin = isAllowedDittoFeatureApiOrigin(input.apiBaseUrl)
  if (!origin) return FLAGS_OFF
  try {
    const url = new URL("/api/v5/features", origin.origin).toString()
    const res = await fetch(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${input.bearerToken.trim()}`,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(8_000),
    })
    if (!res.ok) return FLAGS_OFF
    const body = (await res.json()) as {
      features?: Record<string, unknown>
    } | null
    const enabled =
      body?.features?.instagram_local_auth === true &&
      body?.features?.instagram_write_tools === true
    return {
      enabled,
      nativeSchedule:
        enabled && body?.features?.instagram_native_schedule === true,
    }
  } catch {
    return FLAGS_OFF
  }
}

export interface RegisterInstagramWriteServiceOptions {
  readonly authManager: InstagramLocalSessionManager
  readonly publisher: InstagramPublisherLike
  readonly trustedSender: (event: IpcMainInvokeEvent) => boolean
  readonly isAppContents: (contents: WebContents) => boolean
  readonly isQuitting: () => boolean
  readonly logError: (message: string, error?: unknown) => void
  readonly getParentWindow?: () => BrowserWindow | null
  readonly verifyFeatureFlags?: (input: {
    readonly apiBaseUrl?: string
    readonly bearerToken?: string
  }) => Promise<boolean | InstagramCloudFlagState>
}

export function registerInstagramWriteService(
  options: RegisterInstagramWriteServiceOptions
): InstagramWriteService {
  const baseDir = path.join(app.getPath("userData"), INSTAGRAM_LOCAL_DIR)
  // Confine directory roots strictly to Ditto's own staged userData root; every
  // user image must be explicitly granted via the main-process native OS file
  // picker (`allowPickedPath`), never via blanket home-directory roots.
  const allowedMediaRoots = [baseDir]

  const confirmWriteAction = async (
    summary: InstagramWriteConfirmationSummary
  ): Promise<boolean> => {
    const parent = options.getParentWindow?.() ?? null
    const labels = confirmLabelsForAction(summary.action)
    const dialogOpts = {
      type: "question" as const,
      title: labels.title,
      message: labels.message,
      detail: formatConfirmDetail(summary),
      buttons: ["Cancel", labels.button],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    }
    const result =
      parent && !parent.isDestroyed()
        ? await dialog.showMessageBox(parent, dialogOpts)
        : await dialog.showMessageBox(dialogOpts)
    return result.response === 1
  }

  const emitScheduleUpdate = (
    posts: readonly InstagramScheduledPostSummary[]
  ) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed() && options.isAppContents(win.webContents)) {
        win.webContents.send(INSTAGRAM_SCHEDULE_EVENT_CHANNEL, posts)
      }
    }
  }

  const service = new InstagramWriteService({
    authManager: options.authManager,
    publisher: options.publisher,
    confirmWriteAction,
    ledger: new FileInstagramWriteProposalLedger(
      path.join(baseDir, "instagram-write-ledger.json"),
      options.logError
    ),
    scheduleStore: new FileInstagramScheduleStore(baseDir, options.logError),
    allowedMediaRoots,
    // Fail-closed kill switch: scheduler remains paused until the renderer
    // confirms both `instagram_local_auth` and `instagram_write_tools` are ON.
    initialFeatureEnabled: false,
    onScheduleChange: emitScheduleUpdate,
    logError: options.logError,
  })

  const onResume = () => service.handleSystemResume()
  if (app.isReady()) {
    service.startScheduler()
    powerMonitor?.on?.("resume", onResume)
  } else {
    void app.whenReady().then(() => {
      service.startScheduler()
      powerMonitor?.on?.("resume", onResume)
    })
  }
  const origShutdown = service.shutdown.bind(service)
  service.shutdown = () => {
    powerMonitor?.removeListener?.("resume", onResume)
    origShutdown()
  }

  const verifyFlags =
    options.verifyFeatureFlags ?? verifyInstagramCloudFeatureFlags
  let flagSyncGeneration = 0

  ipcMain.handle(
    INSTAGRAM_WRITE_CHANNEL,
    async (
      event,
      operation: unknown,
      payload?: unknown
    ): Promise<InstagramWriteIpcResult> => {
      if (options.isQuitting() || !options.trustedSender(event)) {
        return {
          ok: false,
          code: "unauthorized",
          message: "Unauthorized Instagram write request.",
        }
      }
      try {
        switch (operation) {
          case "execute": {
            const req =
              payload && typeof payload === "object" && !Array.isArray(payload)
                ? (payload as InstagramWriteExecuteRequest)
                : null
            if (!req) {
              return {
                ok: false,
                code: "invalid_request",
                message: "Invalid Instagram write request.",
              }
            }
            const receipt = await service.execute(req)
            return { ok: true, value: receipt }
          }
          case "proposal-status": {
            const id = typeof payload === "string" ? payload : ""
            return { ok: true, status: service.getProposalStatus(id) }
          }
          case "list-scheduled": {
            return { ok: true, posts: service.listScheduledPosts() }
          }
          case "cancel-scheduled": {
            const id = typeof payload === "string" ? payload : ""
            const post = await service.cancelScheduledPost(id)
            return { ok: true, post }
          }
          case "publish-scheduled-now": {
            const id = typeof payload === "string" ? payload : ""
            const post = await service.publishScheduledNow(id)
            return { ok: true, post }
          }
          case "set-feature-enabled": {
            const gen = ++flagSyncGeneration
            const parsed =
              typeof payload === "boolean"
                ? { enabled: payload }
                : payload &&
                    typeof payload === "object" &&
                    !Array.isArray(payload)
                  ? (payload as {
                      enabled?: unknown
                      apiBaseUrl?: unknown
                      bearerToken?: unknown
                    })
                  : { enabled: false }
            if (parsed.enabled !== true) {
              service.setFeatureEnabled(false)
              service.setNativeScheduleEnabled(false)
              return { ok: true, enabled: false }
            }
            // Authoritative main-process verification: never trust renderer
            // `enabled: true` without verifying both cloud flags against an
            // allowlisted Ditto API host.
            const verified = await verifyFlags({
              apiBaseUrl:
                typeof parsed.apiBaseUrl === "string"
                  ? parsed.apiBaseUrl
                  : undefined,
              bearerToken:
                typeof parsed.bearerToken === "string"
                  ? parsed.bearerToken
                  : undefined,
            })
            const flags: InstagramCloudFlagState =
              typeof verified === "boolean"
                ? { enabled: verified, nativeSchedule: false }
                : verified
            if (gen === flagSyncGeneration) {
              service.setFeatureEnabled(flags.enabled)
              service.setNativeScheduleEnabled(
                flags.enabled && flags.nativeSchedule
              )
            }
            return { ok: true, enabled: service.isFeatureEnabled() }
          }
          case "pick-media-files": {
            const parent = options.getParentWindow?.() ?? null
            const openOpts: Electron.OpenDialogOptions = {
              title:
                "Select images for Instagram (1 for post, 2–10 for carousel)",
              properties: ["openFile", "multiSelections"],
              filters: [
                {
                  name: "Images",
                  extensions: ["jpg", "jpeg", "png", "webp"],
                },
              ],
            }
            const res =
              parent && !parent.isDestroyed()
                ? await dialog.showOpenDialog(parent, openOpts)
                : await dialog.showOpenDialog(openOpts)
            if (res.canceled || res.filePaths.length === 0) {
              return { ok: true, files: [] }
            }
            const picked: InstagramPickedMediaFile[] = []
            for (const rawPath of res.filePaths.slice(
              0,
              INSTAGRAM_MAX_CAROUSEL_ITEMS
            )) {
              service.allowPickedPath(rawPath)
              const validated = validateConfinedLocalImage(rawPath, [
                path.dirname(rawPath),
              ])
              picked.push({
                filePath: validated.realPath,
                fileName: validated.fileName,
                mimeType: validated.mimeType,
                sizeBytes: validated.sizeBytes,
              })
            }
            return { ok: true, files: picked }
          }
          case "stage-artifact-media": {
            const req =
              payload && typeof payload === "object" && !Array.isArray(payload)
                ? (payload as InstagramStageArtifactMediaRequest)
                : null
            if (!req) {
              return {
                ok: false,
                code: "invalid_request",
                message: "Invalid Instagram artifact staging request.",
              }
            }
            const files = await service.stageArtifactMedia(req)
            return { ok: true, files }
          }
          default:
            return {
              ok: false,
              code: "invalid_request",
              message: "Unknown Instagram write operation.",
            }
        }
      } catch (err) {
        if (err instanceof InstagramWriteServiceError) {
          return { ok: false, code: err.code, message: err.message }
        }
        options.logError("Instagram write IPC error", err)
        return {
          ok: false,
          code: "failed",
          message:
            err instanceof Error
              ? err.message
              : "Could not complete Instagram action.",
        }
      }
    }
  )

  return service
}
