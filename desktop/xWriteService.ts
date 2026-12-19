/**
 * Electron main-process executor for device-local X write actions
 * (create post, reply, repost, quote post, send DM) backed strictly by
 * `XLocalAuthManager` (local `x.com` browser session sealed in OS keychain).
 *
 * Security invariants (Option 2 — zero X Developer App, zero cloud custody):
 * - Raw cookies (`auth_token`, `ct0`, `twid`, `kdt`, etc.) NEVER leave Electron
 *   main process and NEVER cross IPC to the renderer or reach Ditto cloud.
 * - Under `writeApprovalMode: "always_ask"` (default), approval is owned by
 *   Electron main process via a native OS confirmation dialog showing the
 *   action, resolved target/recipient, and full text. The renderer CANNOT
 *   self-assert `userApproved: true` to bypass `always_ask`.
 * - Approved text replies use a verified Ditto Browser profile and the local presence gate.
 * - Every direct HTTP request (including encrypted DM executors) flows through
 *   `XLocalAuthManager.executeAuthorizedXRequest`, which enforces:
 *   1. Strict HTTPS host allowlist (`x.com`, `api.x.com`, `upload.x.com`, `upload.twitter.com`).
 *   2. `writeApprovalMode` (`"always_ask"` vs opt-in `"allow_autonomous"`).
 *   3. Optional `requireUserPresence` (Touch ID on macOS).
 *   4. Immediate disconnect / sign-out / quit `AbortSignal` kill switch.
 * - Durable proposal-ID dedupe ledger (non-sensitive receipts only; zero DM
 *   text, zero cookies, zero PINs) records dispatched writes BEFORE network
 *   submission so uncertain outcomes (e.g. unreadable response or missing post
 *   ID) block replay rather than risking duplicate posts.
 * - Direct Messages honor X's PIN & encrypted DM protocol:
 *   - Encrypted/PIN-gated DMs NEVER silently downgrade to plaintext REST.
 *   - DM text and PINs are NEVER logged, NEVER persisted to disk, and NEVER
 *     echoed in receipts or error messages.
 */
import { ReplyBlocked, type XBrowserReplyDriver } from "./xBrowserReply"
import { app, dialog, ipcMain } from "electron"
import type { BrowserWindow, IpcMainInvokeEvent } from "electron"
import { createHash, randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import {
  PINNED_X_GRAPHQL_OPERATION_IDS,
  X_GRAPHQL_BASE_URL,
  XGraphqlOperationIds,
  type XGraphqlOperationName,
} from "./xGraphqlOperations"
import {
  isXIdPlaceholderUsername,
  X_ID_PLACEHOLDER_USERNAME_PREFIX,
  XLocalAuthError,
  type XLocalAuthErrorCode,
  type XLocalAuthManager,
} from "./xLocalAuth"

export const X_WRITE_CHANNEL = "desktop:x-write"

// x.com Relay persisted mutations. The web client POSTs `{ queryId,
// variables }` to `https://api.x.com/graphql/<id>/<name>` (no `features` payload); the
// server checks the variables against the persisted operation, so they must
// match its argument list exactly (`dark_request` and `tweet_id` are gone) and
// include the Relay "provided variables" it declares. The ids rotate with
// x.com deploys: `XGraphqlOperationIds` starts from the pinned ids and
// re-reads them from x.com's public bundle when X says an id is unknown.
export const X_CREATE_TWEET_QUERY_ID =
  PINNED_X_GRAPHQL_OPERATION_IDS.CreateTweet
export const X_CREATE_NOTE_TWEET_QUERY_ID =
  PINNED_X_GRAPHQL_OPERATION_IDS.createTweetNoteTweetMutation
export const X_CREATE_RETWEET_QUERY_ID =
  PINNED_X_GRAPHQL_OPERATION_IDS.CreateRetweet
export const X_WEB_CREATE_TWEET_URL = `${X_GRAPHQL_BASE_URL}/${X_CREATE_TWEET_QUERY_ID}/CreateTweet`
/** Posts longer than the standard limit (X Premium long posts). */
export const X_WEB_CREATE_NOTE_TWEET_URL = `${X_GRAPHQL_BASE_URL}/${X_CREATE_NOTE_TWEET_QUERY_ID}/createTweetNoteTweetMutation`
export const X_WEB_CREATE_RETWEET_URL = `${X_GRAPHQL_BASE_URL}/${X_CREATE_RETWEET_QUERY_ID}/CreateRetweet`

/**
 * Relay provided variables declared by CreateTweet and
 * createTweetNoteTweetMutation. They only shape the returned tweet fields;
 * the request is rejected while any is missing.
 */
export const X_TWEET_MUTATION_PROVIDED_VARIABLES: Readonly<
  Record<string, boolean>
> = {
  __relay_internal__pv__xclientsfeaturesappviewerisloggedinrelayprovider: true,
  __relay_internal__pv__brandpartnerlabelenabledrelayprovider: false,
  __relay_internal__pv__brandpartnerreviewenabledrelayprovider: false,
  __relay_internal__pv__xclientsfeaturestweetcomponentsmediavideochaptersfetchenabledrelayprovider: false,
  __relay_internal__pv__composerv2enabledrelayprovider: false,
  __relay_internal__pv__replydownvoteenabledrelayprovider: false,
  __relay_internal__pv__xclientsfeaturestweetcomponentspostctapostctafetchenabledrelayprovider: false,
  __relay_internal__pv__xclientsfeaturestweetcomponentsgrokanalyzepostrelayprovider: false,
  __relay_internal__pv__xclientsfeaturestranslationgroktranslatedpostenabledrelayprovider: false,
  __relay_internal__pv__xclientsfeaturestranslationnoteautotranslationenabledrelayprovider: false,
  __relay_internal__pv__xclientsfeaturestweetliveeventpostcontextliveeventpostcontextenabledrelayprovider: false,
  __relay_internal__pv__xclientsfeaturestweetsportspostcontextenabledrelayprovider: false,
}

/**
 * Builds the `{ queryId, variables }` body x.com's web client sends for a
 * persisted mutation; the query id is the path segment before the operation
 * name, so test URL overrides stay self-consistent.
 */
export function xGraphqlMutationBody(
  url: string,
  variables: Record<string, unknown>,
  providedVariables: Readonly<Record<string, unknown>> = {}
): Record<string, unknown> {
  const segments = new URL(url).pathname.split("/").filter(Boolean)
  const queryId = segments.at(-2) ?? ""
  return { queryId, variables: { ...variables, ...providedVariables } }
}
export const X_WEB_USER_SHOW_URL = "https://x.com/i/api/1.1/users/show.json"
export const X_WEB_DM_NEW_URL = "https://x.com/i/api/1.1/dm/new2.json"

const X_STANDARD_POST_LIMIT = 280
const X_LONG_POST_LIMIT = 25_000
const X_DM_MAX_LENGTH = 10_000
const X_WEIGHTED_URL_LENGTH = 23
const LEDGER_MAX_ENTRIES = 500

const URL_TOKEN_REGEX = /https?:\/\/[^\s<>"]+/g
const NUMERIC_ID_REGEX = /^[0-9]{1,24}$/
const HANDLE_REGEX = /^[A-Za-z0-9_]{1,15}$/
const PIN_REGEX = /^[0-9]{4,16}$/
const PROPOSAL_ID_REGEX = /^[A-Za-z0-9_.:-]{1,128}$/
const IDEMPOTENCY_KEY_REGEX = /^[A-Za-z0-9_.:-]{8,128}$/

const FORBIDDEN_CREDENTIAL_KEYS = new Set([
  "auth_token",
  "ct0",
  "twid",
  "kdt",
  "att",
  "guest_id",
  "cookie",
  "cookies",
  "token",
  "access_token",
  "refresh_token",
  "oauth_token",
  "authorization",
  "x-csrf-token",
  "x_csrf_token",
  "session_secret",
])

export type XWriteActionType =
  | "create_post"
  | "reply_post"
  | "repost"
  | "quote_post"
  | "send_dm"

export type XReplySettings =
  | "everyone"
  | "mentionedUsers"
  | "following"
  | "subscribers"
  | "verified"

export interface XWriteExecuteRequest {
  readonly senderAccountId?: string
  readonly proposalId?: string
  readonly idempotencyKey?: string
  readonly action: XWriteActionType
  readonly text?: string
  readonly targetPostId?: string
  readonly replySettings?: XReplySettings
  readonly mediaIds?: readonly string[]
  readonly recipientHandle?: string
  readonly recipientUserId?: string
  readonly dmConversationId?: string
  readonly encryptedDm?: boolean
  /**
   * Local-only X DM PIN for PIN-protected / encrypted DM flows. Never logged,
   * never persisted, never sent to Ditto cloud.
   */
  readonly localDmPin?: string
}

export interface XWriteReceipt {
  readonly action: XWriteActionType
  readonly postId?: string
  readonly postUrl?: string
  readonly targetPostId?: string
  readonly reposted?: boolean
  readonly dmEventId?: string
  readonly dmConversationId?: string
  readonly dmContentOmitted?: boolean
}

export type XWriteProposalOutcome =
  | "pending"
  | "in_flight"
  | "uncertain"
  | "confirmed"

export interface XWriteProposalStatus {
  readonly proposalId: string
  /** True ONLY when X confirmed the write succeeded (`outcome === "confirmed"`). */
  readonly executed: boolean
  readonly outcome: XWriteProposalOutcome
  readonly receipt?: XWriteReceipt
  readonly executedAt?: string
}

export interface XWriteCapabilities {
  readonly browserReplySupported?: boolean
  readonly encryptedDmSupported: boolean
}

export interface XWriteConfirmationSummary {
  readonly action: XWriteActionType
  readonly accountHandle?: string
  readonly targetLabel?: string
  readonly targetUrl?: string
  readonly text?: string
  readonly mediaCount: number
}

export type XWriteServiceErrorCode =
  | XLocalAuthErrorCode
  | "invalid_request"
  | "already_executed"
  | "duplicate_in_flight"
  | "outcome_uncertain"
  | "x_dm_pin_required"
  | "x_dm_encrypted_protocol_required"
  | "x_api_error"
  | "unauthorized"

export class XWriteServiceError extends Error {
  constructor(
    readonly code: XWriteServiceErrorCode,
    message: string,
    readonly explicitRejection = false,
    /** HTTP status X answered with, when it answered at all. */
    readonly httpStatus?: number
  ) {
    super(message)
    this.name = "XWriteServiceError"
  }
}

export type AuthorizedXTransport = (init: {
  readonly url: string
  readonly method: "GET" | "POST"
  readonly headers?: Readonly<Record<string, string>>
  readonly body?: string
}) => Promise<Response>

export interface XEncryptedDMExecutor {
  /**
   * Executes an end-to-end encrypted DM strictly through the auth-manager-owned
   * `executeAuthorizedRequest` transport so session policy (`writeApprovalMode`,
   * Touch ID `requireUserPresence`), HTTPS host allowlist, and disconnect/quit
   * `AbortSignal` kill switches are always enforced. Never receives raw cookies.
   */
  sendEncryptedDM(input: {
    readonly executeAuthorizedRequest: AuthorizedXTransport
    readonly recipientUserId?: string
    readonly recipientHandle?: string
    readonly dmConversationId?: string
    readonly text: string
    readonly pin: string
  }): Promise<{ dmEventId: string; dmConversationId?: string }>
}

export interface XWriteLedgerEntry {
  readonly proposalId: string
  readonly idempotencyKey?: string
  readonly outcome: "uncertain" | "confirmed"
  readonly receipt: XWriteReceipt
  readonly executedAt: string
}

export interface XWriteProposalLedger {
  get(proposalId: string): XWriteLedgerEntry | null
  findByIdempotencyKey(idempotencyKey: string): XWriteLedgerEntry | null
  record(entry: XWriteLedgerEntry): void
  remove?(proposalId: string): void
}

/**
 * In-memory proposal ledger (used by unit tests or as a fallback when no file
 * path is configured). Never stores DM text, PINs, or session cookies.
 */
export class MemoryXWriteProposalLedger implements XWriteProposalLedger {
  private readonly entries = new Map<string, XWriteLedgerEntry>()

  get(proposalId: string): XWriteLedgerEntry | null {
    return this.entries.get(proposalId) ?? null
  }

  findByIdempotencyKey(idempotencyKey: string): XWriteLedgerEntry | null {
    const trimmed = idempotencyKey.trim()
    if (!trimmed) return null
    let confirmedMatch: XWriteLedgerEntry | null = null
    for (const entry of this.entries.values()) {
      if (entry.idempotencyKey !== trimmed) continue
      if (entry.outcome === "uncertain") return entry
      confirmedMatch = entry
    }
    return confirmedMatch
  }

  record(entry: XWriteLedgerEntry): void {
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

/**
 * Durable file-backed ledger of executed X write proposal IDs stored under
 * Electron's userData directory. Stores ONLY sanitized non-sensitive receipts
 * (never DM text, never PINs, never cookies).
 */
export class FileXWriteProposalLedger implements XWriteProposalLedger {
  private readonly filePath: string
  private readonly logError: (message: string, error?: unknown) => void
  private readonly cache = new Map<string, XWriteLedgerEntry>()
  private loaded = false

  constructor(
    filePath: string,
    logError?: (message: string, error?: unknown) => void
  ) {
    this.filePath = filePath
    this.logError =
      logError ??
      ((message, error) => {
        console.error(message, error)
      })
  }

  private ensureLoaded(): void {
    if (this.loaded) return
    this.loaded = true
    try {
      if (!fs.existsSync(this.filePath)) return
      const raw = fs.readFileSync(this.filePath, "utf8")
      const parsed = JSON.parse(raw) as unknown
      if (!Array.isArray(parsed)) return
      for (const item of parsed) {
        if (!item || typeof item !== "object") continue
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
            const receipt = sanitizeReceiptForLedger(r)
            const outcome: "uncertain" | "confirmed" =
              rec.outcome === "uncertain"
                ? "uncertain"
                : rec.outcome === "confirmed"
                  ? "confirmed"
                  : receipt.postId || receipt.reposted || receipt.dmEventId
                    ? "confirmed"
                    : "uncertain"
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
        `Failed to read X write proposal ledger from ${this.filePath}`,
        err
      )
    }
  }

  private flush(): void {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true })
      const tmp = `${this.filePath}.tmp.${process.pid}`
      fs.writeFileSync(
        tmp,
        JSON.stringify(Array.from(this.cache.values()), null, 2),
        { encoding: "utf8", mode: 0o600 }
      )
      fs.renameSync(tmp, this.filePath)
    } catch (err) {
      this.logError(
        `Failed to persist X write proposal ledger to ${this.filePath}`,
        err
      )
    }
  }

  get(proposalId: string): XWriteLedgerEntry | null {
    this.ensureLoaded()
    return this.cache.get(proposalId) ?? null
  }

  findByIdempotencyKey(idempotencyKey: string): XWriteLedgerEntry | null {
    this.ensureLoaded()
    const trimmed = idempotencyKey.trim()
    if (!trimmed) return null
    let confirmedMatch: XWriteLedgerEntry | null = null
    for (const entry of this.cache.values()) {
      if (entry.idempotencyKey !== trimmed) continue
      if (entry.outcome === "uncertain") return entry
      confirmedMatch = entry
    }
    return confirmedMatch
  }

  record(entry: XWriteLedgerEntry): void {
    this.ensureLoaded()
    const sanitized: XWriteLedgerEntry = {
      proposalId: entry.proposalId,
      ...(entry.idempotencyKey &&
      IDEMPOTENCY_KEY_REGEX.test(entry.idempotencyKey)
        ? { idempotencyKey: entry.idempotencyKey }
        : {}),
      outcome: entry.outcome,
      executedAt: entry.executedAt,
      receipt: sanitizeReceiptForLedger(
        entry.receipt as unknown as Record<string, unknown>
      ),
    }
    this.cache.set(sanitized.proposalId, sanitized)
    if (this.cache.size > LEDGER_MAX_ENTRIES) {
      for (const [key, existing] of this.cache) {
        if (this.cache.size <= LEDGER_MAX_ENTRIES) break
        if (key !== sanitized.proposalId && existing.outcome !== "uncertain") {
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

function sanitizeReceiptForLedger(raw: Record<string, unknown>): XWriteReceipt {
  const action = raw.action as XWriteActionType
  return {
    action,
    ...(typeof raw.postId === "string" ? { postId: raw.postId } : {}),
    ...(typeof raw.postUrl === "string" ? { postUrl: raw.postUrl } : {}),
    ...(typeof raw.targetPostId === "string"
      ? { targetPostId: raw.targetPostId }
      : {}),
    ...(typeof raw.reposted === "boolean" ? { reposted: raw.reposted } : {}),
    ...(typeof raw.dmEventId === "string" ? { dmEventId: raw.dmEventId } : {}),
    ...(typeof raw.dmConversationId === "string"
      ? { dmConversationId: raw.dmConversationId }
      : {}),
    ...(raw.dmContentOmitted === true ? { dmContentOmitted: true } : {}),
  }
}

export interface XWriteServiceOptions {
  readonly browserReply?: Pick<XBrowserReplyDriver, "send">
  readonly authManager: Pick<
    XLocalAuthManager,
    | "authorizeBrowserReply"
    | "statusWithHandles"
    | "withSender"
    | "executeAuthorizedXRequest"
    | "readSessionCookiesForMainProcess"
    | "getSessionPolicy"
    | "status"
  >
  /**
   * Main-process-owned confirmation callback used whenever
   * `policy.writeApprovalMode === "always_ask"`. Receives the exact action,
   * resolved target/recipient, and full text to be sent. Must return `true`
   * only after out-of-renderer user confirmation (e.g. native OS dialog).
   * Fails closed if omitted under `always_ask`.
   */
  readonly confirmWriteAction?: (
    summary: XWriteConfirmationSummary
  ) => Promise<boolean>
  readonly ledger?: XWriteProposalLedger
  readonly encryptedDmExecutor?: XEncryptedDMExecutor
  /** Current x.com persisted mutation ids (defaults resolve from x.com). */
  readonly operationIds?: XGraphqlOperationIds
  readonly userShowUrl?: string
  readonly dmNewUrl?: string
  readonly logError?: (message: string) => void
  readonly now?: () => number
}

export function countXWeightedPostLength(text: string): number {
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

function redactSensitiveText(
  message: string,
  secrets: readonly (string | undefined)[]
): string {
  let out = message
  for (const s of secrets) {
    const secret = s?.trim()
    if (secret) {
      out = out.split(secret).join("[REDACTED]")
    }
  }
  return out
}

function normalizeHandle(raw?: string): string {
  if (!raw) return ""
  const cleaned = raw.trim().replace(/^@/, "")
  return HANDLE_REGEX.test(cleaned) ? cleaned : ""
}

function extractErrorDetail(parsed: unknown): string {
  if (!parsed || typeof parsed !== "object") return ""
  const rec = parsed as Record<string, unknown>
  if (Array.isArray(rec.errors) && rec.errors.length > 0) {
    const first = rec.errors[0]
    if (first && typeof first === "object" && "message" in first) {
      const m = (first as { message?: unknown }).message
      if (typeof m === "string" && m.trim()) return m.trim()
    }
    return "X returned an API error."
  }
  if (typeof rec.detail === "string" && rec.detail.trim())
    return rec.detail.trim()
  if (typeof rec.title === "string" && rec.title.trim()) return rec.title.trim()
  return ""
}

function isXPinOrEncryptedDMError(status: number, detail: string): boolean {
  if (status !== 200 && status !== 400 && status !== 403 && status !== 428) {
    return false
  }
  const lower = detail.toLowerCase()
  return (
    lower.includes("pin") ||
    lower.includes("passcode") ||
    lower.includes("encrypted") ||
    lower.includes("e2ee") ||
    lower.includes("xchat")
  )
}

function extractCreatedTweetId(parsed: unknown): string {
  if (!parsed || typeof parsed !== "object") return ""
  const rec = parsed as Record<string, unknown>
  // GraphQL CreateTweet response shape:
  // { data: { create_tweet: { tweet_results: { result: { rest_id: "..." } } } } }
  const data = rec.data as Record<string, unknown> | undefined
  // createTweetNoteTweetMutation answers under `notetweet_create`.
  const createTweet = (data?.create_tweet ?? data?.notetweet_create) as
    | Record<string, unknown>
    | undefined
  const tweetResults = createTweet?.tweet_results as
    | Record<string, unknown>
    | undefined
  const result = tweetResults?.result as Record<string, unknown> | undefined
  if (typeof result?.rest_id === "string" && result.rest_id) {
    return result.rest_id
  }
  // Fallback v2/v1 shapes
  if (typeof data?.id === "string" && data.id) return data.id
  if (typeof rec.id_str === "string" && rec.id_str) return rec.id_str
  return ""
}

function extractDmEventReceipt(parsed: unknown): {
  dmEventId: string
  dmConversationId?: string
} {
  if (!parsed || typeof parsed !== "object") return { dmEventId: "" }
  const rec = parsed as Record<string, unknown>
  const entries = Array.isArray(rec.entries) ? rec.entries : []
  for (const entry of entries) {
    if (entry && typeof entry === "object" && "message" in entry) {
      const msg = (entry as { message?: Record<string, unknown> }).message
      const id = typeof msg?.id === "string" ? msg.id : ""
      const convId =
        typeof msg?.conversation_id === "string"
          ? msg.conversation_id
          : undefined
      if (id || convId) return { dmEventId: id, dmConversationId: convId }
    }
  }
  const data = rec.data as Record<string, unknown> | undefined
  const dmEventId =
    typeof data?.dm_event_id === "string" ? data.dm_event_id : ""
  const dmConversationId =
    typeof data?.dm_conversation_id === "string"
      ? data.dm_conversation_id
      : undefined
  return { dmEventId, dmConversationId }
}

function presenceReasonForAction(action: XWriteActionType): string {
  switch (action) {
    case "create_post":
      return "publish a post to X"
    case "reply_post":
      return "post a reply on X"
    case "repost":
      return "repost on X"
    case "quote_post":
      return "publish a quote post on X"
    case "send_dm":
      return "send a direct message on X"
  }
}

function actionConfirmLabel(action: XWriteActionType): {
  title: string
  message: string
  button: string
} {
  switch (action) {
    case "create_post":
      return {
        title: "Confirm X Post",
        message: "Publish this post to X from your local session?",
        button: "Post",
      }
    case "reply_post":
      return {
        title: "Confirm X Reply",
        message: "Publish this reply on X from your local session?",
        button: "Reply",
      }
    case "repost":
      return {
        title: "Confirm X Repost",
        message: "Repost this post on X from your local session?",
        button: "Repost",
      }
    case "quote_post":
      return {
        title: "Confirm X Quote Post",
        message: "Publish this quote post on X from your local session?",
        button: "Quote Post",
      }
    case "send_dm":
      return {
        title: "Confirm X Direct Message",
        message: "Send this direct message on X from your local session?",
        button: "Send DM",
      }
  }
}

function formatConfirmationDetail(summary: XWriteConfirmationSummary): string {
  const lines: string[] = []
  if (summary.accountHandle) {
    lines.push(
      isXIdPlaceholderUsername(summary.accountHandle)
        ? `Account: X account ID ${summary.accountHandle.slice(X_ID_PLACEHOLDER_USERNAME_PREFIX.length)}`
        : `Account: @${summary.accountHandle.replace(/^@/, "")}`
    )
  }
  if (summary.targetLabel) {
    lines.push(`Target: ${summary.targetLabel}`)
  }
  if (summary.targetUrl) {
    lines.push(`URL: ${summary.targetUrl}`)
  }
  if (summary.mediaCount > 0) {
    lines.push(
      `Attachments: ${summary.mediaCount} uploaded media item${summary.mediaCount === 1 ? "" : "s"}`
    )
  }
  if (summary.text) {
    lines.push("", summary.text)
  }
  return lines.join("\n")
}

function containsForbiddenCredentialKey(raw: unknown): boolean {
  if (!raw || typeof raw !== "object") return false
  if (Array.isArray(raw)) {
    return raw.some((item) => containsForbiddenCredentialKey(item))
  }
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (FORBIDDEN_CREDENTIAL_KEYS.has(key.toLowerCase())) {
      return true
    }
    if (containsForbiddenCredentialKey(val)) {
      return true
    }
  }
  return false
}

const PRE_DISPATCH_AUTH_ERRORS = new Set<XWriteServiceErrorCode>([
  "approval_required",
  "not_connected",
  "stopped",
  "unavailable",
  "user_presence_denied",
  "user_presence_unavailable",
  "invalid_request",
])

export class XWriteService {
  private readonly browserReply?: XWriteServiceOptions["browserReply"]
  private readonly authManager: XWriteServiceOptions["authManager"]
  private readonly confirmWriteAction?: XWriteServiceOptions["confirmWriteAction"]
  private readonly ledger: XWriteProposalLedger
  private readonly encryptedDmExecutor?: XEncryptedDMExecutor
  private readonly operationIds: XGraphqlOperationIds
  private readonly userShowUrl: string
  private readonly dmNewUrl: string
  private readonly logError: (message: string) => void
  private readonly now: () => number
  private readonly inFlightProposals = new Set<string>()
  private readonly inFlightIdempotencyKeys = new Set<string>()

  constructor(options: XWriteServiceOptions) {
    this.browserReply = options.browserReply
    this.authManager = options.authManager
    this.confirmWriteAction = options.confirmWriteAction
    this.ledger = options.ledger ?? new MemoryXWriteProposalLedger()
    this.encryptedDmExecutor = options.encryptedDmExecutor
    this.operationIds = options.operationIds ?? new XGraphqlOperationIds()
    this.userShowUrl = options.userShowUrl ?? X_WEB_USER_SHOW_URL
    this.dmNewUrl = options.dmNewUrl ?? X_WEB_DM_NEW_URL
    this.logError = options.logError ?? (() => {})
    this.now = options.now ?? (() => Date.now())
  }

  getCapabilities(): XWriteCapabilities {
    return {
      ...(this.browserReply ? { browserReplySupported: true } : {}),
      encryptedDmSupported: Boolean(this.encryptedDmExecutor),
    }
  }

  getProposalStatus(proposalId: string): XWriteProposalStatus {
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

  private collectSecretsToRedact(request: XWriteExecuteRequest): string[] {
    const secrets: string[] = []
    if (request.localDmPin?.trim()) secrets.push(request.localDmPin.trim())
    const cookies = this.authManager.readSessionCookiesForMainProcess()
    if (cookies) {
      for (const value of Object.values(cookies)) {
        if (value) secrets.push(value)
      }
    }
    if (request.action === "send_dm" && request.text?.trim()) {
      secrets.push(request.text.trim())
    }
    return secrets
  }

  /**
   * Enforces main-process-owned confirmation under `always_ask`. Returns the
   * boolean to pass as `userApproved` into `XLocalAuthManager`:
   * - Under `always_ask`: requires out-of-renderer confirmation via
   *   `confirmWriteAction`, returning `true` ONLY if confirmed (throws
   *   `approval_required` otherwise).
   * - Under `allow_autonomous`: returns `false` so `XLocalAuthManager` enforces
   *   the vault policy directly (including Touch ID & abort checks).
   */
  private async authorizeInMainProcess(
    summary: XWriteConfirmationSummary
  ): Promise<boolean> {
    const status = this.authManager.status()
    if (!status.connected) {
      throw new XWriteServiceError(
        "not_connected",
        "Connect your X account in Ditto Desktop first.",
        true
      )
    }
    const policy = this.authManager.getSessionPolicy()
    if (policy.writeApprovalMode === "allow_autonomous") {
      return false
    }
    if (!this.confirmWriteAction) {
      throw new XWriteServiceError(
        "approval_required",
        "Native X write confirmation is required under always_ask mode.",
        true
      )
    }
    let confirmed = false
    try {
      confirmed = await this.confirmWriteAction({
        ...summary,
        accountHandle: status.account?.username ?? summary.accountHandle,
      })
    } catch {
      confirmed = false
    }
    if (!confirmed) {
      throw new XWriteServiceError(
        "approval_required",
        "X write action was cancelled — nothing was sent.",
        true
      )
    }
    return true
  }

  /** Standard posts use CreateTweet; longer (Premium) posts the note mutation. */
  private tweetMutationName(text: string): XGraphqlOperationName {
    return countXWeightedPostLength(text) > X_STANDARD_POST_LIMIT
      ? "createTweetNoteTweetMutation"
      : "CreateTweet"
  }

  /**
   * Sends one persisted mutation. X answers 404 for a persisted id it no
   * longer defines, before executing anything; then the current ids are
   * re-read from x.com's bundle and the mutation is sent once more with the
   * new id. A failed re-read is surfaced as an explicit rejection, so the
   * proposal is released and nothing was posted.
   */
  private async postMutation(
    name: XGraphqlOperationName,
    variables: Record<string, unknown>,
    providedVariables: Readonly<Record<string, unknown>>,
    auth: { readonly userApproved: boolean; readonly presenceReason: string },
    secretsToRedact: readonly string[]
  ): Promise<unknown> {
    let sentUrl = ""
    let attempts = 0
    const send = () => {
      attempts++
      const url = this.operationIds.url(name)
      sentUrl = url
      return this.requestJson(
        url,
        {
          method: "POST",
          mutating: true,
          userApproved: auth.userApproved,
          presenceReason: auth.presenceReason,
          isDM: false,
          body: xGraphqlMutationBody(url, variables, providedVariables),
          operation: name,
          attempt: attempts,
        },
        secretsToRedact
      )
    }
    try {
      return await send()
    } catch (err) {
      if (!(err instanceof XWriteServiceError) || err.httpStatus !== 404) {
        throw err
      }
      // Another write may already have rotated this id while ours was in
      // flight: retry with it without another bundle walk.
      if (this.operationIds.url(name) !== sentUrl) {
        this.logError(`X ${name} id rotated; retrying with x.com's current id`)
        return send()
      }
      try {
        await this.operationIds.refresh(name)
      } catch {
        this.logError(`X ${name} id could not be re-read from x.com`)
        throw new XWriteServiceError(
          "x_api_error",
          "X changed how posting works and Ditto could not read the update from x.com. Nothing was posted; try again later.",
          true
        )
      }
      if (this.operationIds.url(name) === sentUrl) throw err
      this.logError(`X ${name} id rotated; retrying with x.com's current id`)
      return send()
    }
  }

  private async requestJson(
    url: string,
    init: {
      operation?: XGraphqlOperationName
      attempt?: number
      method: "GET" | "POST"
      mutating: boolean
      userApproved: boolean
      presenceReason: string
      isDM: boolean
      body?: Record<string, unknown>
    },
    secretsToRedact: readonly string[]
  ): Promise<unknown> {
    let response: Response
    try {
      response = await this.authManager.executeAuthorizedXRequest({
        url,
        method: init.method,
        mutating: init.mutating,
        userApproved: init.userApproved,
        presenceReason: init.presenceReason,
        headers:
          init.body !== undefined
            ? {
                "Content-Type": "application/json",
                Accept: "application/json",
              }
            : { Accept: "application/json" },
        body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      })
    } catch (err) {
      if (err instanceof XLocalAuthError) {
        throw new XWriteServiceError(
          err.code,
          redactSensitiveText(err.message, secretsToRedact),
          PRE_DISPATCH_AUTH_ERRORS.has(err.code)
        )
      }
      this.logError("X local write request failed before response")
      throw new XWriteServiceError(
        "x_api_error",
        "Could not reach X from this computer or confirm whether the action completed. Check X before retrying."
      )
    }

    const rawText = await response.text().catch(() => "")
    let parsed: unknown = null
    if (rawText) {
      try {
        parsed = JSON.parse(rawText)
      } catch {
        parsed = null
      }
    }

    const apiErrorDetail = extractErrorDetail(parsed)
    if (!response.ok || apiErrorDetail) {
      // Never include the URL, headers, draft or arbitrary provider text in 404 diagnostics.
      const shape = !rawText.trim()
        ? "empty"
        : parsed !== null
          ? "JSON"
          : rawText.trimStart().startsWith("<")
            ? "markup"
            : "text"
      const providerCode = (parsed as { errors?: { code?: unknown }[] } | null)
        ?.errors?.[0]?.code
      const code =
        typeof providerCode === "number" &&
        Number.isInteger(providerCode) &&
        providerCode >= 0 &&
        providerCode <= 99999
          ? `, X code ${providerCode}`
          : ""
      const diagnostic =
        init.operation && response.status === 404
          ? ` [POST api.x.com/graphql ${init.operation}, attempt ${init.attempt}, ${shape}${code}]`
          : ""
      const detail = diagnostic
        ? `HTTP 404${diagnostic}`
        : apiErrorDetail || `HTTP ${response.status}`
      if (init.isDM && isXPinOrEncryptedDMError(response.status, detail)) {
        throw new XWriteServiceError(
          "x_dm_pin_required",
          "X requires your DM PIN or encrypted DM session for this conversation. Complete PIN verification on X directly — Ditto will never store your PIN or downgrade an encrypted DM.",
          true
        )
      }
      this.logError(
        `X local write returned HTTP ${response.status}${diagnostic}`
      )
      throw new XWriteServiceError(
        "x_api_error",
        redactSensitiveText(
          `X rejected the request: ${detail}`,
          secretsToRedact
        ),
        // Explicit 4xx or GraphQL error rejection means X refused the write;
        // 5xx responses are uncertain and must not be automatically replayed.
        response.status < 500,
        response.status
      )
    }

    return parsed
  }

  async execute(request: XWriteExecuteRequest): Promise<XWriteReceipt> {
    const status = this.authManager.status()
    const id = request.senderAccountId ?? status.account?.id
    if (
      !id ||
      !(status.accounts ?? (status.account ? [status.account] : [])).some(
        (account) => account.id === id
      )
    ) {
      throw new XWriteServiceError(
        "not_connected",
        "The selected X account is no longer connected.",
        true
      )
    }
    return this.authManager.withSender(id, () => this.executeForSender(request))
  }

  private async executeForSender(
    request: XWriteExecuteRequest
  ): Promise<XWriteReceipt> {
    const proposalId = (request.proposalId ?? "").trim()
    if (proposalId && !PROPOSAL_ID_REGEX.test(proposalId)) {
      throw new XWriteServiceError(
        "invalid_request",
        "Invalid proposal ID.",
        true
      )
    }
    const rawIdempotencyKey = (request.idempotencyKey ?? "").trim()
    if (rawIdempotencyKey && !IDEMPOTENCY_KEY_REGEX.test(rawIdempotencyKey)) {
      throw new XWriteServiceError(
        "invalid_request",
        "Invalid idempotencyKey.",
        true
      )
    }
    // Derive a fallback key when the caller omits idempotencyKey so concurrent
    // in-flight writes and uncertain dispatched writes are fenced against
    // duplicate posting, while confirmed fallback matches still permit later
    // intentional identical writes.
    const idempotencyKey =
      rawIdempotencyKey || this.deriveFallbackIdempotencyKey(request)

    if (proposalId) {
      const existing = this.ledger.get(proposalId)
      if (existing) {
        if (existing.outcome === "confirmed") {
          throw new XWriteServiceError(
            "already_executed",
            "This X action was already sent."
          )
        }
        throw new XWriteServiceError(
          "outcome_uncertain",
          "This X action was already dispatched and its outcome could not be confirmed. Check X directly before trying again so you do not post twice."
        )
      }
      if (this.inFlightProposals.has(proposalId)) {
        throw new XWriteServiceError(
          "duplicate_in_flight",
          "This X action is already in progress.",
          true
        )
      }
    }

    if (idempotencyKey) {
      if (this.inFlightIdempotencyKeys.has(idempotencyKey)) {
        throw new XWriteServiceError(
          "duplicate_in_flight",
          "An identical X action is already executing. Wait for it to finish before trying again.",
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
            throw new XWriteServiceError(
              "already_executed",
              "This X action was already sent on an earlier approval card.",
              true
            )
          }
        } else {
          throw new XWriteServiceError(
            "outcome_uncertain",
            "An earlier approval for this X action ended with an unknown outcome. Check X directly before retrying.",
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
      proposalId ||
      rawIdempotencyKey ||
      (idempotencyKey ? `fallback-${randomUUID()}` : "")
    let dispatched = false
    const markDispatched = () => {
      if (!ledgerProposalId || dispatched) return
      dispatched = true
      this.ledger.record({
        proposalId: ledgerProposalId,
        ...(idempotencyKey ? { idempotencyKey } : {}),
        outcome: "uncertain",
        receipt: {
          action: request.action,
          ...(request.targetPostId
            ? { targetPostId: request.targetPostId.trim() }
            : {}),
          ...(request.action === "send_dm" ? { dmContentOmitted: true } : {}),
        },
        executedAt: new Date(this.now()).toISOString(),
      })
    }

    try {
      const receipt = await this.executeValidated(request, markDispatched)
      if (ledgerProposalId) {
        this.ledger.record({
          proposalId: ledgerProposalId,
          ...(idempotencyKey ? { idempotencyKey } : {}),
          outcome: "confirmed",
          receipt,
          executedAt: new Date(this.now()).toISOString(),
        })
      }
      return receipt
    } catch (err) {
      // Only release a pre-recorded proposal when X or local validation
      // explicitly rejected the write before/without side effects. Uncertain
      // outcomes (network drop, unreadable 200 body, missing postId) keep the
      // proposal marked in the ledger so retries never duplicate-post.
      if (
        ledgerProposalId &&
        dispatched &&
        err instanceof XWriteServiceError &&
        err.explicitRejection
      ) {
        this.ledger.remove?.(ledgerProposalId)
      }
      throw err
    } finally {
      if (proposalId) {
        this.inFlightProposals.delete(proposalId)
      }
      if (idempotencyKey) {
        this.inFlightIdempotencyKeys.delete(idempotencyKey)
      }
    }
  }

  private deriveFallbackIdempotencyKey(request: XWriteExecuteRequest): string {
    if (!VALID_ACTIONS.has(request.action)) return ""
    // Resolving a display handle must not change a pending write’s deduplication key.
    const account = (
      this.authManager.status({ stored: true }).account?.username ?? ""
    )
      .trim()
      .toLowerCase()
    // SHA-256 is one-way so DM drafts never appear in ledger keys.
    const payload = JSON.stringify([
      request.action,
      account,
      (request.targetPostId ?? "").trim(),
      (request.text ?? "").trim(),
      (request.replySettings ?? "").trim(),
      (request.recipientHandle ?? "").trim().toLowerCase(),
      (request.recipientUserId ?? "").trim(),
      (request.dmConversationId ?? "").trim(),
      request.encryptedDm === true,
      (request.mediaIds ?? []).map((id) => id.trim()),
    ])
    return `x:${createHash("sha256").update(payload).digest("hex").slice(0, 32)}`
  }

  private async executeValidated(
    request: XWriteExecuteRequest,
    markDispatched: () => void
  ): Promise<XWriteReceipt> {
    const presenceReason = presenceReasonForAction(request.action)
    const browserReply =
      request.action === "reply_post" &&
      !request.mediaIds?.length &&
      this.authManager.getSessionPolicy().writeApprovalMode === "always_ask"
        ? this.browserReply
        : undefined
    const secretsToRedact = browserReply
      ? []
      : this.collectSecretsToRedact(request)

    const rawMediaIds = request.mediaIds ?? []
    const validMediaIds = rawMediaIds
      .map((id) => id.trim())
      .filter((id) => NUMERIC_ID_REGEX.test(id))
    if (validMediaIds.length !== rawMediaIds.length) {
      throw new XWriteServiceError(
        "invalid_request",
        "Media IDs must be valid numeric X media IDs.",
        true
      )
    }
    if (
      (request.action === "create_post" ||
        request.action === "reply_post" ||
        request.action === "quote_post") &&
      validMediaIds.length > 4
    ) {
      throw new XWriteServiceError(
        "invalid_request",
        "X posts support at most 4 media attachments.",
        true
      )
    }
    const mediaEntities = validMediaIds.map((media_id) => ({
      media_id,
      tagged_users: [] as string[],
    }))

    switch (request.action) {
      case "create_post": {
        const text = (request.text ?? "").trim()
        if (!text) {
          throw new XWriteServiceError(
            "invalid_request",
            "Post text cannot be empty.",
            true
          )
        }
        if (countXWeightedPostLength(text) > X_LONG_POST_LIMIT) {
          throw new XWriteServiceError(
            "invalid_request",
            `Post text exceeds maximum supported length (${X_LONG_POST_LIMIT} characters).`,
            true
          )
        }
        const userApproved = await this.authorizeInMainProcess({
          action: "create_post",
          text,
          mediaCount: mediaEntities.length,
        })
        const variables: Record<string, unknown> = {
          tweet_text: text,
          media: {
            media_entities: mediaEntities,
            possibly_sensitive: false,
          },
          semantic_annotation_ids: [],
        }
        if (request.replySettings && request.replySettings !== "everyone") {
          variables.conversation_control = { mode: request.replySettings }
        }
        markDispatched()
        const parsed = await this.postMutation(
          this.tweetMutationName(text),
          variables,
          X_TWEET_MUTATION_PROVIDED_VARIABLES,
          { userApproved, presenceReason },
          secretsToRedact
        )
        const postId = extractCreatedTweetId(parsed)
        if (!postId) {
          throw new XWriteServiceError(
            "x_api_error",
            "X did not confirm a created post ID; check X before retrying to avoid duplicate posts."
          )
        }
        return {
          action: "create_post",
          postId,
          postUrl: `https://x.com/i/web/status/${postId}`,
        }
      }

      case "reply_post": {
        const text = (request.text ?? "").trim()
        const targetPostId = (request.targetPostId ?? "").trim()
        if (!text) {
          throw new XWriteServiceError(
            "invalid_request",
            "Reply text cannot be empty.",
            true
          )
        }
        if (!NUMERIC_ID_REGEX.test(targetPostId)) {
          throw new XWriteServiceError(
            "invalid_request",
            "Reply requires a valid numeric target post ID.",
            true
          )
        }
        if (countXWeightedPostLength(text) > X_LONG_POST_LIMIT) {
          throw new XWriteServiceError(
            "invalid_request",
            `Reply text exceeds maximum supported length (${X_LONG_POST_LIMIT} characters).`,
            true
          )
        }
        const targetUrl = `https://x.com/i/web/status/${targetPostId}`
        const selected = browserReply
          ? (await this.authManager.statusWithHandles({ forReply: true }))
              .account
          : undefined
        if (
          browserReply &&
          selected &&
          isXIdPlaceholderUsername(selected.username)
        ) {
          throw new XWriteServiceError(
            "x_api_error",
            "Ditto Browser stopped before sending. X did not identify the selected account. Check the sender and try again.",
            true
          )
        }
        const userApproved = await this.authorizeInMainProcess({
          action: "reply_post",
          targetLabel: browserReply
            ? `Post #${targetPostId} in Ditto Browser (may switch the active X account)`
            : `Post #${targetPostId}`,
          targetUrl,
          text,
          mediaCount: mediaEntities.length,
        })
        if (browserReply) {
          if (!selected)
            throw new XWriteServiceError(
              "not_connected",
              "Reconnect the selected X account.",
              true
            )
          const auth = await this.authManager.authorizeBrowserReply(
            userApproved,
            selected.username,
            presenceReason
          )
          let attempted = false
          try {
            const postId = await browserReply.send({
              handle: auth.handle,
              targetPostId,
              text,
              signal: auth.signal,
              beforeClick: () => {
                auth.check()
                markDispatched()
                attempted = true
              },
            })
            if (
              !attempted ||
              !NUMERIC_ID_REGEX.test(postId) ||
              postId === targetPostId
            )
              throw new Error("Missing receipt")
            return {
              action: "reply_post",
              postId,
              postUrl: `https://x.com/${auth.handle}/status/${postId}`,
            }
          } catch (error) {
            if (error instanceof ReplyBlocked || !attempted) {
              throw new XWriteServiceError(
                "x_api_error",
                "Ditto Browser stopped before sending. " +
                  (error instanceof ReplyBlocked
                    ? error.message
                    : "Check browser control and sign in to X."),
                true
              )
            }
            throw new XWriteServiceError(
              "outcome_uncertain",
              "Ditto Browser could not confirm this reply. Check X before trying again."
            )
          }
        }
        markDispatched()
        const parsed = await this.postMutation(
          this.tweetMutationName(text),
          {
            tweet_text: text,
            reply: {
              in_reply_to_tweet_id: targetPostId,
              exclude_reply_user_ids: [],
            },
            media: {
              media_entities: mediaEntities,
              possibly_sensitive: false,
            },
            semantic_annotation_ids: [],
          },
          X_TWEET_MUTATION_PROVIDED_VARIABLES,
          { userApproved, presenceReason },
          secretsToRedact
        )
        const postId = extractCreatedTweetId(parsed)
        if (!postId) {
          throw new XWriteServiceError(
            "x_api_error",
            "X did not confirm a created reply ID; check X before retrying to avoid duplicate replies."
          )
        }
        return {
          action: "reply_post",
          postId,
          targetPostId,
          postUrl: `https://x.com/i/web/status/${postId}`,
        }
      }

      case "repost": {
        const targetPostId = (request.targetPostId ?? "").trim()
        if (!NUMERIC_ID_REGEX.test(targetPostId)) {
          throw new XWriteServiceError(
            "invalid_request",
            "Repost requires a valid numeric target post ID.",
            true
          )
        }
        const targetUrl = `https://x.com/i/web/status/${targetPostId}`
        const userApproved = await this.authorizeInMainProcess({
          action: "repost",
          targetLabel: `Post #${targetPostId}`,
          targetUrl,
          mediaCount: 0,
        })
        markDispatched()
        // CreateRetweet's variables are camelCase (`tweetId`).
        await this.postMutation(
          "CreateRetweet",
          { tweetId: targetPostId },
          {},
          { userApproved, presenceReason },
          secretsToRedact
        )
        return {
          action: "repost",
          targetPostId,
          postUrl: targetUrl,
          reposted: true,
        }
      }

      case "quote_post": {
        const text = (request.text ?? "").trim()
        const targetPostId = (request.targetPostId ?? "").trim()
        if (!text) {
          throw new XWriteServiceError(
            "invalid_request",
            "Quote post text cannot be empty.",
            true
          )
        }
        if (!NUMERIC_ID_REGEX.test(targetPostId)) {
          throw new XWriteServiceError(
            "invalid_request",
            "Quote post requires a valid numeric target post ID.",
            true
          )
        }
        if (countXWeightedPostLength(text) > X_LONG_POST_LIMIT) {
          throw new XWriteServiceError(
            "invalid_request",
            `Quote post text exceeds maximum supported length (${X_LONG_POST_LIMIT} characters).`,
            true
          )
        }
        const targetUrl = `https://x.com/i/web/status/${targetPostId}`
        const userApproved = await this.authorizeInMainProcess({
          action: "quote_post",
          targetLabel: `Post #${targetPostId}`,
          targetUrl,
          text,
          mediaCount: mediaEntities.length,
        })
        markDispatched()
        const parsed = await this.postMutation(
          this.tweetMutationName(text),
          {
            tweet_text: text,
            attachment_url: targetUrl,
            media: {
              media_entities: mediaEntities,
              possibly_sensitive: false,
            },
            semantic_annotation_ids: [],
          },
          X_TWEET_MUTATION_PROVIDED_VARIABLES,
          { userApproved, presenceReason },
          secretsToRedact
        )
        const postId = extractCreatedTweetId(parsed)
        if (!postId) {
          throw new XWriteServiceError(
            "x_api_error",
            "X did not confirm a created quote post ID; check X before retrying to avoid duplicate posts."
          )
        }
        return {
          action: "quote_post",
          postId,
          targetPostId,
          postUrl: `https://x.com/i/web/status/${postId}`,
        }
      }

      case "send_dm": {
        const text = (request.text ?? "").trim()
        if (!text) {
          throw new XWriteServiceError(
            "invalid_request",
            "DM text cannot be empty.",
            true
          )
        }
        if (Array.from(text).length > X_DM_MAX_LENGTH) {
          throw new XWriteServiceError(
            "invalid_request",
            `DM text exceeds X's ${X_DM_MAX_LENGTH}-character limit.`,
            true
          )
        }

        // Enforce single unambiguous DM recipient identifier so a displayed
        // handle can never disagree with a hidden user or conversation ID.
        const rawHandle = (request.recipientHandle ?? "").trim()
        const handle = normalizeHandle(rawHandle)
        if (rawHandle && !handle) {
          throw new XWriteServiceError(
            "invalid_request",
            "Invalid X recipient handle.",
            true
          )
        }
        let recipientUserId = (request.recipientUserId ?? "").trim()
        if (recipientUserId && !NUMERIC_ID_REGEX.test(recipientUserId)) {
          throw new XWriteServiceError(
            "invalid_request",
            "recipientUserId must be a numeric X user ID.",
            true
          )
        }
        const dmConversationId = (request.dmConversationId ?? "").trim()
        if (dmConversationId && dmConversationId.length > 64) {
          throw new XWriteServiceError(
            "invalid_request",
            "dmConversationId is too long.",
            true
          )
        }
        const providedRecipientCount =
          (handle ? 1 : 0) +
          (recipientUserId ? 1 : 0) +
          (dmConversationId ? 1 : 0)
        if (providedRecipientCount === 0) {
          throw new XWriteServiceError(
            "invalid_request",
            "DM requires exactly one of recipientHandle, recipientUserId, or dmConversationId.",
            true
          )
        }
        if (providedRecipientCount > 1) {
          throw new XWriteServiceError(
            "invalid_request",
            "DM accepts only one recipient identifier (provide exactly one of recipientHandle, recipientUserId, or dmConversationId).",
            true
          )
        }

        if (request.encryptedDm) {
          if (validMediaIds.length > 0) {
            throw new XWriteServiceError(
              "invalid_request",
              "Encrypted X DMs do not support media attachments.",
              true
            )
          }
          if (!this.encryptedDmExecutor) {
            throw new XWriteServiceError(
              "x_dm_encrypted_protocol_required",
              "X's encrypted DM protocol requires X's end-to-end encrypted session with your PIN and cannot be sent over standard unencrypted DM endpoints. Open X directly so this message is never downgraded to plaintext.",
              true
            )
          }
          const pin = (request.localDmPin ?? "").trim()
          if (!PIN_REGEX.test(pin)) {
            throw new XWriteServiceError(
              "x_dm_pin_required",
              "Enter your X DM PIN (4 to 16 digits) on this computer. Your PIN stays in volatile device memory and is never sent to Ditto cloud.",
              true
            )
          }
          const targetLabel = handle
            ? `@${handle} (encrypted DM)`
            : recipientUserId
              ? `User ID ${recipientUserId} (encrypted DM)`
              : `Conversation ${dmConversationId} (encrypted DM)`
          const userApproved = await this.authorizeInMainProcess({
            action: "send_dm",
            targetLabel,
            text,
            mediaCount: mediaEntities.length,
          })
          // Route every encrypted DM network operation through
          // XLocalAuthManager.executeAuthorizedXRequest so session policy,
          // Touch ID user presence, HTTPS allowlist, and disconnect/quit
          // AbortSignal kill switches are always enforced. Once any POST has
          // been dispatched, never release the dedupe entry on mid-flow errors.
          let sentMutatingRequest = false
          const executeAuthorizedRequest: AuthorizedXTransport = async (
            init
          ) => {
            const hadPriorMutation = sentMutatingRequest
            if (init.method === "POST") {
              sentMutatingRequest = true
            }
            try {
              return await this.authManager.executeAuthorizedXRequest({
                url: init.url,
                method: init.method,
                mutating: init.method === "POST",
                userApproved,
                presenceReason,
                headers: init.headers,
                body: init.body,
              })
            } catch (err) {
              if (err instanceof XLocalAuthError) {
                throw new XWriteServiceError(
                  err.code,
                  redactSensitiveText(err.message, secretsToRedact),
                  !hadPriorMutation && PRE_DISPATCH_AUTH_ERRORS.has(err.code)
                )
              }
              throw err
            }
          }
          markDispatched()
          const encRes = await this.encryptedDmExecutor.sendEncryptedDM({
            executeAuthorizedRequest,
            recipientUserId: recipientUserId || undefined,
            recipientHandle: handle || undefined,
            dmConversationId: dmConversationId || undefined,
            text,
            pin,
          })
          return {
            action: "send_dm",
            dmEventId: encRes.dmEventId,
            dmConversationId:
              encRes.dmConversationId ?? (dmConversationId || undefined),
            dmContentOmitted: true,
          }
        }

        if (validMediaIds.length > 1) {
          throw new XWriteServiceError(
            "invalid_request",
            "X Direct Messages support at most 1 media attachment.",
            true
          )
        }

        // Resolve handle to numeric user ID BEFORE native confirmation so the
        // confirmation dialog displays the exact resolved recipient.
        let resolvedTargetLabel = dmConversationId
          ? `Conversation ${dmConversationId}`
          : `User ID ${recipientUserId}`
        if (handle) {
          const lookup = (await this.requestJson(
            `${this.userShowUrl}?screen_name=${encodeURIComponent(handle)}`,
            {
              method: "GET",
              mutating: false,
              userApproved: false,
              presenceReason,
              isDM: true,
            },
            secretsToRedact
          )) as Record<string, unknown> | null
          const resolvedId =
            typeof lookup?.id_str === "string"
              ? lookup.id_str.trim()
              : typeof lookup?.id === "number"
                ? String(lookup.id)
                : ""
          if (!NUMERIC_ID_REGEX.test(resolvedId)) {
            throw new XWriteServiceError(
              "x_api_error",
              `Could not resolve X user ID for @${handle}.`,
              true
            )
          }
          recipientUserId = resolvedId
          resolvedTargetLabel = `@${handle} (User ID ${resolvedId})`
        }

        const userApproved = await this.authorizeInMainProcess({
          action: "send_dm",
          targetLabel: resolvedTargetLabel,
          text,
          mediaCount: mediaEntities.length,
        })

        const dmBody: Record<string, unknown> = {
          text,
          request_id: randomUUID(),
          cards_platform: "Web-12",
          include_cards: 1,
        }
        if (dmConversationId) {
          dmBody.conversation_id = dmConversationId
        } else {
          dmBody.recipient_ids = recipientUserId
        }
        if (mediaEntities.length > 0) {
          dmBody.media_id = mediaEntities[0]!.media_id
        }

        markDispatched()
        const parsed = await this.requestJson(
          this.dmNewUrl,
          {
            method: "POST",
            mutating: true,
            userApproved,
            presenceReason,
            isDM: true,
            body: dmBody,
          },
          secretsToRedact
        )
        const { dmEventId, dmConversationId: resolvedConv } =
          extractDmEventReceipt(parsed)
        return {
          action: "send_dm",
          dmEventId,
          dmConversationId: resolvedConv ?? (dmConversationId || undefined),
          dmContentOmitted: true,
        }
      }
    }
  }
}

export type XWriteIpcResult =
  | { ok: true; value: XWriteReceipt }
  | { ok: true; status: XWriteProposalStatus }
  | { ok: true; capabilities: XWriteCapabilities }
  | { ok: false; code: XWriteServiceErrorCode; message?: string }

export interface RegisterXWriteServiceOptions {
  readonly browserReply?: XWriteServiceOptions["browserReply"]
  readonly authManager: XLocalAuthManager
  readonly trustedSender: (event: IpcMainInvokeEvent) => boolean
  readonly isQuitting: () => boolean
  readonly logError: (message: string, error?: unknown) => void
  readonly getParentWindow?: () => BrowserWindow | null
  readonly confirmWriteAction?: (
    summary: XWriteConfirmationSummary
  ) => Promise<boolean>
  readonly ledger?: XWriteProposalLedger
  readonly encryptedDmExecutor?: XEncryptedDMExecutor
}

const VALID_ACTIONS = new Set<string>([
  "create_post",
  "reply_post",
  "repost",
  "quote_post",
  "send_dm",
])

const VALID_REPLY_SETTINGS = new Set<string>([
  "everyone",
  "mentionedUsers",
  "following",
  "subscribers",
  "verified",
])

export function registerXWriteService(
  options: RegisterXWriteServiceOptions
): XWriteService {
  const defaultConfirmWriteAction = async (
    summary: XWriteConfirmationSummary
  ): Promise<boolean> => {
    const labels = actionConfirmLabel(summary.action)
    const parent = options.getParentWindow?.() ?? null
    const dialogOptions = {
      type: "question" as const,
      buttons: ["Cancel", labels.button],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
      title: labels.title,
      message: labels.message,
      detail: formatConfirmationDetail(summary),
    }
    const result =
      parent && !parent.isDestroyed()
        ? await dialog.showMessageBox(parent, dialogOptions)
        : await dialog.showMessageBox(dialogOptions)
    return result.response === 1
  }

  const defaultLedger = (() => {
    try {
      return new FileXWriteProposalLedger(
        path.join(app.getPath("userData"), "x-write-executed-proposals.json"),
        options.logError
      )
    } catch {
      return new MemoryXWriteProposalLedger()
    }
  })()

  const service = new XWriteService({
    authManager: options.authManager,
    browserReply: options.browserReply,
    confirmWriteAction: options.confirmWriteAction ?? defaultConfirmWriteAction,
    ledger: options.ledger ?? defaultLedger,
    encryptedDmExecutor: options.encryptedDmExecutor,
    logError: (msg) => options.logError(msg),
  })

  ipcMain.handle(
    X_WRITE_CHANNEL,
    async (
      event,
      method: unknown,
      payload?: unknown
    ): Promise<XWriteIpcResult> => {
      if (options.isQuitting() || !options.trustedSender(event)) {
        return { ok: false, code: "unauthorized" }
      }

      if (method === "capabilities") {
        return { ok: true, capabilities: service.getCapabilities() }
      }

      if (method === "status") {
        const proposalId =
          payload &&
          typeof payload === "object" &&
          !Array.isArray(payload) &&
          typeof (payload as Record<string, unknown>).proposalId === "string"
            ? ((payload as Record<string, unknown>).proposalId as string)
            : ""
        if (!proposalId || !PROPOSAL_ID_REGEX.test(proposalId.trim())) {
          return { ok: false, code: "invalid_request" }
        }
        return { ok: true, status: service.getProposalStatus(proposalId) }
      }

      if (
        method !== "execute" ||
        !payload ||
        typeof payload !== "object" ||
        Array.isArray(payload)
      ) {
        return { ok: false, code: "invalid_request" }
      }
      if (containsForbiddenCredentialKey(payload)) {
        return {
          ok: false,
          code: "invalid_request",
          message:
            "Session cookies or tokens must never be sent from renderer to main process.",
        }
      }

      const raw = payload as Record<string, unknown>
      if (typeof raw.action !== "string" || !VALID_ACTIONS.has(raw.action)) {
        return { ok: false, code: "invalid_request" }
      }

      const mediaIds = Array.isArray(raw.mediaIds)
        ? raw.mediaIds.filter((x): x is string => typeof x === "string")
        : undefined
      const replySettings =
        typeof raw.replySettings === "string" &&
        VALID_REPLY_SETTINGS.has(raw.replySettings)
          ? (raw.replySettings as XReplySettings)
          : undefined

      try {
        // Note: renderer-supplied `userApproved` is intentionally ignored.
        // Main process owns confirmation under `always_ask`.
        const receipt = await service.execute({
          senderAccountId:
            typeof raw.senderAccountId === "string"
              ? raw.senderAccountId
              : undefined,
          proposalId:
            typeof raw.proposalId === "string" ? raw.proposalId : undefined,
          idempotencyKey:
            typeof raw.idempotencyKey === "string"
              ? raw.idempotencyKey
              : undefined,
          action: raw.action as XWriteActionType,
          text: typeof raw.text === "string" ? raw.text : undefined,
          targetPostId:
            typeof raw.targetPostId === "string" ? raw.targetPostId : undefined,
          replySettings,
          mediaIds,
          recipientHandle:
            typeof raw.recipientHandle === "string"
              ? raw.recipientHandle
              : undefined,
          recipientUserId:
            typeof raw.recipientUserId === "string"
              ? raw.recipientUserId
              : undefined,
          dmConversationId:
            typeof raw.dmConversationId === "string"
              ? raw.dmConversationId
              : undefined,
          encryptedDm: raw.encryptedDm === true,
          localDmPin:
            typeof raw.localDmPin === "string" ? raw.localDmPin : undefined,
        })
        return { ok: true, value: receipt }
      } catch (err) {
        if (err instanceof XWriteServiceError) {
          return { ok: false, code: err.code, message: err.message }
        }
        if (err instanceof XLocalAuthError) {
          return { ok: false, code: err.code, message: err.message }
        }
        options.logError("X local write IPC failed")
        return { ok: false, code: "failed" }
      }
    }
  )

  return service
}

export { X_STANDARD_POST_LIMIT }
