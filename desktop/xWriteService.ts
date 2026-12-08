/**
 * Electron main-process executor for device-local X write actions
 * (create post, reply, repost, quote post, send DM) backed strictly by
 * `XLocalAuthManager` (local `x.com` browser session sealed in OS keychain).
 *
 * Security invariants (Option 2 — zero X Developer App, zero cloud custody):
 * - Raw cookies (`auth_token`, `ct0`, `twid`, `kdt`, etc.) NEVER leave Electron
 *   main process and NEVER cross IPC to the renderer or reach Ditto cloud.
 * - Every HTTP request flows through `XLocalAuthManager.executeAuthorizedXRequest`
 *   which enforces:
 *   1. Strict HTTPS host allowlist (`x.com`, `api.x.com`, `upload.x.com`, `upload.twitter.com`).
 *   2. `writeApprovalMode`: `"always_ask"` (default) requires `userApproved: true`
 *      from an explicit user click; opt-in `"allow_autonomous"` permits unattended
 *      agent posting while Ditto Desktop is open.
 *   3. Optional `requireUserPresence` (Touch ID on macOS).
 *   4. Immediate disconnect / sign-out / quit `AbortSignal` kill switch.
 * - Direct Messages honor X's PIN & encrypted DM protocol:
 *   - Encrypted/PIN-gated DMs NEVER silently downgrade to plaintext REST.
 *   - DM text and PINs are NEVER logged, NEVER persisted to disk, and NEVER
 *     echoed in receipts or error messages.
 */
import { ipcMain } from "electron"
import type { IpcMainInvokeEvent } from "electron"
import { randomUUID } from "node:crypto"
import {
  XLocalAuthError,
  type XLocalAuthErrorCode,
  type XLocalAuthManager,
} from "./xLocalAuth"

export const X_WRITE_CHANNEL = "desktop:x-write"

export const X_WEB_CREATE_TWEET_URL =
  "https://x.com/i/api/graphql/CreateTweet/CreateTweet"
export const X_WEB_CREATE_RETWEET_URL =
  "https://x.com/i/api/graphql/CreateRetweet/CreateRetweet"
export const X_WEB_USER_SHOW_URL = "https://x.com/i/api/1.1/users/show.json"
export const X_WEB_DM_NEW_URL = "https://x.com/i/api/1.1/dm/new2.json"

const X_STANDARD_POST_LIMIT = 280
const X_LONG_POST_LIMIT = 25_000
const X_DM_MAX_LENGTH = 10_000
const X_WEIGHTED_URL_LENGTH = 23

const URL_TOKEN_REGEX = /https?:\/\/[^\s<>"]+/g
const NUMERIC_ID_REGEX = /^[0-9]{1,24}$/
const HANDLE_REGEX = /^[A-Za-z0-9_]{1,15}$/
const PIN_REGEX = /^[0-9]{4,16}$/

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
  /**
   * True ONLY when triggered by an explicit user approval click on an approval
   * card. Under `writeApprovalMode: "always_ask"` (default), `XLocalAuthManager`
   * refuses mutating writes unless `userApproved === true`. Under user-opted-in
   * `writeApprovalMode: "allow_autonomous"`, unattended writes may pass `false`.
   */
  readonly userApproved?: boolean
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

export type XWriteServiceErrorCode =
  | XLocalAuthErrorCode
  | "invalid_request"
  | "x_dm_pin_required"
  | "x_dm_encrypted_protocol_required"
  | "x_api_error"
  | "unauthorized"

export class XWriteServiceError extends Error {
  constructor(
    readonly code: XWriteServiceErrorCode,
    message: string
  ) {
    super(message)
    this.name = "XWriteServiceError"
  }
}

export interface XEncryptedDMExecutor {
  sendEncryptedDM(input: {
    readonly cookies: Readonly<Record<string, string>>
    readonly recipientUserId?: string
    readonly recipientHandle?: string
    readonly dmConversationId?: string
    readonly text: string
    readonly pin: string
  }): Promise<{ dmEventId: string; dmConversationId?: string }>
}

export interface XWriteServiceOptions {
  readonly authManager: Pick<
    XLocalAuthManager,
    | "executeAuthorizedXRequest"
    | "readSessionCookiesForMainProcess"
    | "getSessionPolicy"
    | "status"
  >
  readonly encryptedDmExecutor?: XEncryptedDMExecutor
  readonly createTweetUrl?: string
  readonly createRetweetUrl?: string
  readonly userShowUrl?: string
  readonly dmNewUrl?: string
  readonly logError?: (message: string) => void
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
    if (s && s.length >= 3) {
      out = out.split(s).join("[REDACTED]")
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
  }
  if (typeof rec.detail === "string" && rec.detail.trim())
    return rec.detail.trim()
  if (typeof rec.title === "string" && rec.title.trim()) return rec.title.trim()
  return ""
}

function isXPinOrEncryptedDMError(status: number, detail: string): boolean {
  if (status !== 400 && status !== 403 && status !== 428) return false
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
  const createTweet = data?.create_tweet as Record<string, unknown> | undefined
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

export class XWriteService {
  private readonly authManager: XWriteServiceOptions["authManager"]
  private readonly encryptedDmExecutor?: XEncryptedDMExecutor
  private readonly createTweetUrl: string
  private readonly createRetweetUrl: string
  private readonly userShowUrl: string
  private readonly dmNewUrl: string
  private readonly logError: (message: string) => void

  constructor(options: XWriteServiceOptions) {
    this.authManager = options.authManager
    this.encryptedDmExecutor = options.encryptedDmExecutor
    this.createTweetUrl = options.createTweetUrl ?? X_WEB_CREATE_TWEET_URL
    this.createRetweetUrl = options.createRetweetUrl ?? X_WEB_CREATE_RETWEET_URL
    this.userShowUrl = options.userShowUrl ?? X_WEB_USER_SHOW_URL
    this.dmNewUrl = options.dmNewUrl ?? X_WEB_DM_NEW_URL
    this.logError = options.logError ?? (() => {})
  }

  private collectSecretsToRedact(request: XWriteExecuteRequest): string[] {
    const secrets: string[] = []
    if (request.localDmPin) secrets.push(request.localDmPin)
    const cookies = this.authManager.readSessionCookiesForMainProcess()
    if (cookies) {
      for (const value of Object.values(cookies)) {
        if (value) secrets.push(value)
      }
    }
    if (request.action === "send_dm" && request.text) {
      secrets.push(request.text)
    }
    return secrets
  }

  private async requestJson(
    url: string,
    init: {
      method: "GET" | "POST"
      mutating: boolean
      userApproved: boolean
      presenceReason: string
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
          redactSensitiveText(err.message, secretsToRedact)
        )
      }
      this.logError("X local write request failed before response")
      throw new XWriteServiceError(
        "x_api_error",
        "Could not reach X from this computer. Check your connection and try again."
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

    if (!response.ok) {
      const detail = extractErrorDetail(parsed) || `HTTP ${response.status}`
      if (isXPinOrEncryptedDMError(response.status, detail)) {
        throw new XWriteServiceError(
          "x_dm_pin_required",
          "X requires your DM PIN or encrypted DM session for this conversation. Complete PIN verification on X directly — Ditto will never store your PIN or downgrade an encrypted DM."
        )
      }
      this.logError(`X local write returned HTTP ${response.status}`)
      throw new XWriteServiceError(
        "x_api_error",
        redactSensitiveText(
          `X rejected the request: ${detail}`,
          secretsToRedact
        )
      )
    }

    return parsed
  }

  async execute(request: XWriteExecuteRequest): Promise<XWriteReceipt> {
    const userApproved = request.userApproved === true
    const presenceReason = presenceReasonForAction(request.action)
    const secretsToRedact = this.collectSecretsToRedact(request)

    const mediaEntities = (request.mediaIds ?? [])
      .map((id) => id.trim())
      .filter((id) => NUMERIC_ID_REGEX.test(id))
      .slice(0, 4)
      .map((media_id) => ({ media_id, tagged_users: [] as string[] }))

    switch (request.action) {
      case "create_post": {
        const text = (request.text ?? "").trim()
        if (!text) {
          throw new XWriteServiceError(
            "invalid_request",
            "Post text cannot be empty."
          )
        }
        if (countXWeightedPostLength(text) > X_LONG_POST_LIMIT) {
          throw new XWriteServiceError(
            "invalid_request",
            `Post text exceeds maximum supported length (${X_LONG_POST_LIMIT} characters).`
          )
        }
        const variables: Record<string, unknown> = {
          tweet_text: text,
          dark_request: false,
          media: {
            media_entities: mediaEntities,
            possibly_sensitive: false,
          },
          semantic_annotation_ids: [],
        }
        if (request.replySettings && request.replySettings !== "everyone") {
          variables.conversation_control = { mode: request.replySettings }
        }
        const parsed = await this.requestJson(
          this.createTweetUrl,
          {
            method: "POST",
            mutating: true,
            userApproved,
            presenceReason,
            body: { variables },
          },
          secretsToRedact
        )
        const postId = extractCreatedTweetId(parsed)
        return {
          action: "create_post",
          postId,
          postUrl: postId ? `https://x.com/i/web/status/${postId}` : undefined,
        }
      }

      case "reply_post": {
        const text = (request.text ?? "").trim()
        const targetPostId = (request.targetPostId ?? "").trim()
        if (!text) {
          throw new XWriteServiceError(
            "invalid_request",
            "Reply text cannot be empty."
          )
        }
        if (!NUMERIC_ID_REGEX.test(targetPostId)) {
          throw new XWriteServiceError(
            "invalid_request",
            "Reply requires a valid numeric target post ID."
          )
        }
        if (countXWeightedPostLength(text) > X_LONG_POST_LIMIT) {
          throw new XWriteServiceError(
            "invalid_request",
            `Reply text exceeds maximum supported length (${X_LONG_POST_LIMIT} characters).`
          )
        }
        const parsed = await this.requestJson(
          this.createTweetUrl,
          {
            method: "POST",
            mutating: true,
            userApproved,
            presenceReason,
            body: {
              variables: {
                tweet_text: text,
                dark_request: false,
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
            },
          },
          secretsToRedact
        )
        const postId = extractCreatedTweetId(parsed)
        return {
          action: "reply_post",
          postId,
          targetPostId,
          postUrl: postId ? `https://x.com/i/web/status/${postId}` : undefined,
        }
      }

      case "repost": {
        const targetPostId = (request.targetPostId ?? "").trim()
        if (!NUMERIC_ID_REGEX.test(targetPostId)) {
          throw new XWriteServiceError(
            "invalid_request",
            "Repost requires a valid numeric target post ID."
          )
        }
        await this.requestJson(
          this.createRetweetUrl,
          {
            method: "POST",
            mutating: true,
            userApproved,
            presenceReason,
            body: {
              variables: {
                tweet_id: targetPostId,
                dark_request: false,
              },
            },
          },
          secretsToRedact
        )
        return {
          action: "repost",
          targetPostId,
          postUrl: `https://x.com/i/web/status/${targetPostId}`,
          reposted: true,
        }
      }

      case "quote_post": {
        const text = (request.text ?? "").trim()
        const targetPostId = (request.targetPostId ?? "").trim()
        if (!text) {
          throw new XWriteServiceError(
            "invalid_request",
            "Quote post text cannot be empty."
          )
        }
        if (!NUMERIC_ID_REGEX.test(targetPostId)) {
          throw new XWriteServiceError(
            "invalid_request",
            "Quote post requires a valid numeric target post ID."
          )
        }
        if (countXWeightedPostLength(text) > X_LONG_POST_LIMIT) {
          throw new XWriteServiceError(
            "invalid_request",
            `Quote post text exceeds maximum supported length (${X_LONG_POST_LIMIT} characters).`
          )
        }
        const parsed = await this.requestJson(
          this.createTweetUrl,
          {
            method: "POST",
            mutating: true,
            userApproved,
            presenceReason,
            body: {
              variables: {
                tweet_text: text,
                attachment_url: `https://x.com/i/web/status/${targetPostId}`,
                dark_request: false,
                media: {
                  media_entities: mediaEntities,
                  possibly_sensitive: false,
                },
                semantic_annotation_ids: [],
              },
            },
          },
          secretsToRedact
        )
        const postId = extractCreatedTweetId(parsed)
        return {
          action: "quote_post",
          postId,
          targetPostId,
          postUrl: postId ? `https://x.com/i/web/status/${postId}` : undefined,
        }
      }

      case "send_dm": {
        const text = (request.text ?? "").trim()
        if (!text) {
          throw new XWriteServiceError(
            "invalid_request",
            "DM text cannot be empty."
          )
        }
        if (Array.from(text).length > X_DM_MAX_LENGTH) {
          throw new XWriteServiceError(
            "invalid_request",
            `DM text exceeds X's ${X_DM_MAX_LENGTH}-character limit.`
          )
        }

        // Enforce approval policy before any encrypted or standard DM execution.
        const policy = this.authManager.getSessionPolicy()
        if (policy.writeApprovalMode === "always_ask" && !userApproved) {
          throw new XWriteServiceError(
            "approval_required",
            "X write approval is required before sending a direct message."
          )
        }

        if (request.encryptedDm) {
          const pin = (request.localDmPin ?? "").trim()
          if (!PIN_REGEX.test(pin)) {
            throw new XWriteServiceError(
              "x_dm_pin_required",
              "Enter your X DM PIN (4 or more digits) on this computer. Your PIN stays in volatile device memory and is never sent to Ditto cloud."
            )
          }
          const cookies = this.authManager.readSessionCookiesForMainProcess()
          if (!cookies) {
            throw new XWriteServiceError(
              "not_connected",
              "Connect your X account in Ditto Desktop first."
            )
          }
          if (!this.encryptedDmExecutor) {
            throw new XWriteServiceError(
              "x_dm_encrypted_protocol_required",
              "X's encrypted DM protocol requires X's end-to-end encrypted session with your PIN and cannot be sent over standard unencrypted DM endpoints. Open X directly so this message is never downgraded to plaintext."
            )
          }
          const encRes = await this.encryptedDmExecutor.sendEncryptedDM({
            cookies,
            recipientUserId: request.recipientUserId,
            recipientHandle:
              normalizeHandle(request.recipientHandle) || undefined,
            dmConversationId: request.dmConversationId,
            text,
            pin,
          })
          return {
            action: "send_dm",
            dmEventId: encRes.dmEventId,
            dmConversationId:
              encRes.dmConversationId ?? request.dmConversationId,
            dmContentOmitted: true,
          }
        }

        let recipientUserId = (request.recipientUserId ?? "").trim()
        const dmConversationId = (request.dmConversationId ?? "").trim()
        if (!dmConversationId && !recipientUserId) {
          const handle = normalizeHandle(request.recipientHandle)
          if (!handle) {
            throw new XWriteServiceError(
              "invalid_request",
              "DM requires recipient_handle, recipient_user_id, or dm_conversation_id."
            )
          }
          const lookup = (await this.requestJson(
            `${this.userShowUrl}?screen_name=${encodeURIComponent(handle)}`,
            {
              method: "GET",
              mutating: false,
              userApproved,
              presenceReason,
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
              `Could not resolve X user ID for @${handle}.`
            )
          }
          recipientUserId = resolvedId
        }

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

        const parsed = await this.requestJson(
          this.dmNewUrl,
          {
            method: "POST",
            mutating: true,
            userApproved,
            presenceReason,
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
  | { ok: false; code: XWriteServiceErrorCode; message?: string }

export interface RegisterXWriteServiceOptions {
  readonly authManager: XLocalAuthManager
  readonly trustedSender: (event: IpcMainInvokeEvent) => boolean
  readonly isQuitting: () => boolean
  readonly logError: (message: string, error?: unknown) => void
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
  const service = new XWriteService({
    authManager: options.authManager,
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
        const receipt = await service.execute({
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
          userApproved: raw.userApproved === true,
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
