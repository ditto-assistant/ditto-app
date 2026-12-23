/**
 * Device-only local X (`x.com`) web-session manager for Ditto Desktop
 * (Electron main process).
 *
 * Mirrors Ditto Desktop's local Discord and Google Messages architecture:
 * - Zero X Developer Portal app, zero OAuth `client_id`, zero X API fees.
 * - Captures the user's own `x.com` session cookies (`auth_token` + `ct0`)
 *   through an isolated temporary Chromium browser (or isolated in-memory
 *   Electron window fallback) without touching the user's daily browser.
 * - Seals session cookies strictly in OS keychain (`XLocalVault` /
 *   `safeStorage`) inside Electron main process; raw cookies NEVER cross IPC
 *   to the renderer and NEVER leave the device to Ditto cloud.
 * - Every outbound request enforces a strict X-only HTTPS host allowlist
 *   (`x.com`, `api.x.com`, `upload.x.com`, `upload.twitter.com`).
 * - Supports optional hardware-backed user presence (`requireUserPresence`,
 *   default `false`) and configurable write approval mode (`always_ask`
 *   default, `allow_autonomous` opt-in for unattended agent-run accounts).
 * - Disconnect removes the selected session. Signing out of Ditto clears all
 *   local X sessions. Shutdown aborts requests without discarding saved logins.
 */
import { AsyncLocalStorage } from "node:async_hooks"
import {
  app,
  type BrowserWindow,
  dialog,
  session as electronSession,
  ipcMain,
  safeStorage,
  systemPreferences,
  type WebContents,
} from "electron"
import type { IpcMainInvokeEvent } from "electron"
import { join } from "node:path"
import { lookupRenderedXProfile, xProfileHandle } from "./xPublicProfile"
import type { SecretCipher } from "./localWallet"
import { stripEmbeddedBrowserTokens } from "./googleMessagesCookies"
import { buildXCookieHeader, extractUserIdFromTwid } from "./xLocalCookies"
import {
  cancelXLocalSignIn,
  signInToXLocal,
  type XLocalSignInResult,
} from "./xLocalSignIn"
import {
  DEFAULT_X_LOCAL_POLICY,
  X_LOCAL_VAULT_DIR,
  type XLocalAccountMetadata,
  type XLocalSessionPolicy,
  type XLocalSessionRecord,
  XLocalVault,
  type XStorageBackendLabel,
  type XWriteApprovalMode,
} from "./xLocalVault"

export const X_LOCAL_AUTH_CHANNEL = "desktop:x-local-auth"

/**
 * X's public first-party web client bearer token (embedded in `x.com`'s public
 * JS bundle; identifies the web client to `/i/api/*` endpoints alongside the
 * user's own `auth_token` and `ct0` cookies).
 */
export const X_WEB_PUBLIC_BEARER =
  "AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA"

/**
 * Account lookups tried in order after sign-in.
 *
 * On 2026-12-10 every REST 1.1 account route answered 404 (code 34) for a
 * freshly signed-in session on Ditto 3.306.0: `api.x.com` verify_credentials,
 * `x.com/i/api` multi/list and settings. The current x.com web client (the
 * `x-web` bundle) reads the signed-in account through the Relay persisted
 * query `viewerQuery`, so that is tried first. Persisted query ids rotate
 * with x.com deploys, so the REST routes stay as later fallbacks and, when
 * every lookup fails without X rejecting the session, `connect()` falls back
 * to the numeric id in the `twid` cookie X set at sign-in (see
 * `twidFallbackAccount`), so connecting never again depends on one private
 * route.
 */
export const X_VIEWER_QUERY_ID = "HcYiSYyoBzhBjXZILa031w"
export const X_VIEWER_QUERY_URL = `https://x.com/i/api/graphql/${X_VIEWER_QUERY_ID}/viewerQuery?variables=${encodeURIComponent(
  JSON.stringify({
    // Relay "provided variables" the query declares; the server rejects the
    // request (422) unless both are present.
    __relay_internal__pv__groktabeducationenabledrelayprovider: false,
    __relay_internal__pv__xclientsfeaturesappviewerisloggedinrelayprovider: true,
  })
)}`
export const X_VERIFY_CREDENTIALS_URL =
  "https://api.x.com/1.1/account/verify_credentials.json?skip_status=true&include_entities=false"
export const X_ACCOUNT_MULTI_LIST_URL =
  "https://x.com/i/api/1.1/account/multi/list.json"
export const X_ACCOUNT_SETTINGS_URL =
  "https://x.com/i/api/1.1/account/settings.json"
export const X_PROFILE_LOOKUP_URLS: readonly string[] = [
  X_VIEWER_QUERY_URL,
  X_VERIFY_CREDENTIALS_URL,
  X_ACCOUNT_MULTI_LIST_URL,
  X_ACCOUNT_SETTINGS_URL,
]
export const X_LOGOUT_URL = "https://x.com/i/api/1.1/account/logout.json"

const REVOKE_TIMEOUT_MS = 10_000
const ALLOWED_X_WEB_HOSTS = new Set([
  "x.com",
  "api.x.com",
  "upload.x.com",
  "upload.twitter.com",
])

export type XLocalAuthErrorCode =
  | "unavailable"
  | "cancelled"
  | "timeout"
  | "not_connected"
  | "disallowed_host"
  | "already_in_progress"
  | "approval_required"
  | "user_presence_unavailable"
  | "user_presence_denied"
  | "stopped"
  | "failed"

export class XLocalAuthError extends Error {
  constructor(
    readonly code: XLocalAuthErrorCode,
    message?: string
  ) {
    super(message ?? `x local auth: ${code}`)
    this.name = "XLocalAuthError"
  }
}

export interface XLocalConnectionStatus {
  readonly connected: boolean
  readonly vaultAvailable: boolean
  readonly storageBackend: XStorageBackendLabel
  readonly pendingAuth: boolean
  readonly userPresenceSupported: boolean
  readonly accounts?: readonly (XLocalAccountMetadata & {
    policy: XLocalSessionPolicy
  })[]
  readonly account: XLocalAccountMetadata | null
  readonly connectedAt: string | null
  readonly policy: XLocalSessionPolicy
}

export interface XLocalDisconnectResult {
  readonly disconnected: true
  readonly revokedRemotely: boolean
  readonly revokeErrorCode?: string
}

export type XLocalAuthFetch = (
  input: string | URL,
  init?: RequestInit
) => Promise<Response>

export interface XLocalPolicyPatch {
  readonly accountId?: string
  readonly requireUserPresence?: boolean
  readonly writeApprovalMode?: XWriteApprovalMode
}

export interface XLocalAuthManagerOptions {
  readonly vault: XLocalVault
  readonly runSignIn?: () => Promise<XLocalSignInResult>
  readonly cancelSignIn?: () => void
  readonly lookupProfile?: typeof lookupRenderedXProfile
  readonly fetchImpl?: XLocalAuthFetch
  readonly logError?: (message: string, error?: unknown) => void
  readonly now?: () => number
  /** Whether this device can prompt hardware-backed user presence (e.g. Touch ID). */
  readonly canPromptUserPresence?: () => boolean
  /** Prompts hardware-backed user presence (throws if cancelled/denied). */
  readonly promptUserPresence?: (reason: string) => Promise<void>
  /**
   * Out-of-renderer main-process confirmation (biometric prompt or native OS
   * dialog) required before weakening active X write/presence protections.
   */
  readonly confirmPolicyDowngrade?: (reason: string) => Promise<void>
  /**
   * Browser User-Agent sent with x.com requests (the embedding Chromium's UA
   * with Electron/Ditto tokens stripped). Defaults to Node's fetch UA.
   */
  readonly userAgent?: string
  /** Test-only endpoint overrides. */
  readonly profileLookupUrls?: readonly string[]
  readonly logoutUrl?: string
}

export interface XMediaPresenceGrant {
  readonly release: () => void
}

export interface XMediaPresenceSessionOptions {
  readonly userApproved?: boolean
  readonly presenceReason?: string
}

export interface XAuthorizedRequestOptions {
  readonly url: string
  readonly method?: string
  readonly headers?: Record<string, string>
  readonly body?: BodyInit | null
  readonly signal?: AbortSignal
  /** Set true for posts, replies, quotes, reposts, DMs, media uploads, etc. */
  readonly mutating?: boolean
  /**
   * Set true by the sibling approval-card flow once the user explicitly
   * confirmed this mutating action. Required when `writeApprovalMode === "always_ask"`.
   */
  readonly userApproved?: boolean
  /** Reason displayed by OS biometric prompt when `requireUserPresence` is enabled. */
  readonly presenceReason?: string
  /**
   * Main-process-only presence grant minted by `beginMediaUploadPresenceSession()`
   * so a single multi-chunk media upload prompts hardware user presence once
   * instead of once per chunk. Strictly scoped to `upload.x.com` /
   * `upload.twitter.com` `/i/media/` endpoints and invalidated on release or
   * disconnect/sign-out/shutdown.
   */
  readonly presenceGrant?: XMediaPresenceGrant
}

const MEDIA_UPLOAD_PRESENCE_HOSTS = new Set([
  "upload.x.com",
  "upload.twitter.com",
])

function isMediaUploadPresenceEndpoint(targetUrl: URL): boolean {
  return (
    targetUrl.protocol === "https:" &&
    MEDIA_UPLOAD_PRESENCE_HOSTS.has(targetUrl.hostname.toLowerCase()) &&
    targetUrl.pathname.startsWith("/i/media/")
  )
}

export function assertAllowedXWebUrl(rawUrl: string): URL {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw new XLocalAuthError("disallowed_host", "Invalid X URL.")
  }
  const host = parsed.hostname.toLowerCase()
  if (parsed.protocol !== "https:" || !ALLOWED_X_WEB_HOSTS.has(host)) {
    throw new XLocalAuthError(
      "disallowed_host",
      `Refused to transmit X session cookies to non-X host: ${host}`
    )
  }
  return parsed
}

function nonEmptyString(value: unknown): string {
  return typeof value === "string" ? value.trim() : ""
}

function idString(value: unknown): string {
  if (typeof value === "string") return value.trim()
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) {
    return String(value)
  }
  return ""
}

function plainRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

/**
 * Flattens the GraphQL `viewerQuery` shape
 * (`data.viewer_v2.user_results.result` with `rest_id`, `core.screen_name`,
 * `core.name`, `avatar.image_url`; older payloads keep these under `legacy`)
 * into the REST field names. Returns null for any other body.
 */
function viewerQueryUser(
  root: Record<string, unknown>
): Record<string, unknown> | null {
  const data = plainRecord(root.data)
  if (!data) return null
  const result =
    plainRecord(
      plainRecord(plainRecord(data.viewer_v2)?.user_results)?.result
    ) ??
    plainRecord(plainRecord(plainRecord(data.viewer)?.user_results)?.result)
  if (!result) return {}
  const core = plainRecord(result.core) ?? {}
  const legacy = plainRecord(result.legacy) ?? {}
  return {
    id_str: result.rest_id,
    screen_name: core.screen_name ?? legacy.screen_name,
    name: core.name ?? legacy.name,
    profile_image_url_https:
      plainRecord(result.avatar)?.image_url ?? legacy.profile_image_url_https,
  }
}

/**
 * Prefix marking a stored `username` that is not a real X handle (the twid
 * fallback). `:` can never appear in an X handle, so handle normalizers reject
 * it instead of rendering `@<id>` or linking `x.com/<id>`.
 */
export const X_ID_PLACEHOLDER_USERNAME_PREFIX = "id:"

export function isXIdPlaceholderUsername(username: string): boolean {
  return username.startsWith(X_ID_PLACEHOLDER_USERNAME_PREFIX)
}

/**
 * Last-resort account for a session X did not reject: the numeric id from the
 * `twid` cookie X set at sign-in. The handle is unknown, so the stored
 * username is an explicit `id:<n>` placeholder, never the bare id.
 */
export function twidFallbackAccount(
  twidUserId: string | null
): XLocalAccountMetadata | null {
  if (!twidUserId) return null
  return {
    id: twidUserId,
    username: `${X_ID_PLACEHOLDER_USERNAME_PREFIX}${twidUserId}`,
    name: "X account",
  }
}

// X may serve a profile page instead of redirecting the numeric URL.
async function publicXHandle(
  id: string,
  fetchImpl: XLocalAuthFetch,
  signal: AbortSignal,
  lookupProfile?: typeof lookupRenderedXProfile
): Promise<string | undefined> {
  if (!/^[1-9][0-9]{0,19}$/.test(id)) return
  try {
    const response = await fetchImpl(`https://x.com/i/user/${id}`, {
      method: "HEAD",
      credentials: "omit",
      redirect: "manual",
      signal: AbortSignal.any([signal, AbortSignal.timeout(2500)]),
    })
    if (signal.aborted) return
    if (response.status === 200 && lookupProfile) {
      const handle = await lookupProfile(id, signal)
      return !signal.aborted && handle
        ? xProfileHandle("/" + handle)
        : undefined
    }
    if (![301, 302, 307, 308].includes(response.status)) return
    return xProfileHandle(response.headers.get("location"))
  } catch {
    // Offline, blocked or timed out. The numeric ID remains usable.
    return
  }
}

/** Account id a lookup body names, even when it carries no handle. */
function lookupBodyAccountId(body: unknown): string {
  const root = plainRecord(body)
  if (!root) return ""
  const viewer = viewerQueryUser(root)
  const record = viewer ?? root
  return (
    idString(record.id_str) || idString(record.user_id) || idString(record.id)
  )
}

/** GraphQL/REST error codes X uses for a rejected session (32, 89, 215). */
function hasXAuthErrorCode(body: unknown): boolean {
  const errors = plainRecord(body)?.errors
  return (
    Array.isArray(errors) &&
    errors.some((error) => {
      const code = plainRecord(error)?.code
      return code === 32 || code === 89 || code === 215
    })
  )
}

/**
 * Reads account metadata from any of the profile lookup shapes: GraphQL
 * `viewerQuery` (see `viewerQueryUser`),
 * verify_credentials (`id_str`, `screen_name`, `name`,
 * `profile_image_url_https`), multi/list (`users[]` with `user_id`,
 * `screen_name`, `name`, `avatar_image_url`) and settings (`screen_name`
 * only). The `twid` id, when known, picks the matching multi/list entry and
 * fills a missing id. Returns null when no username can be found.
 */
export function parseXProfileLookup(
  body: unknown,
  twidUserId: string | null
): XLocalAccountMetadata | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null
  const root = body as Record<string, unknown>
  const viewer = viewerQueryUser(root)
  if (viewer) {
    return parseXProfileLookup(viewer, twidUserId)
  }
  let record: Record<string, unknown> = root
  if (Array.isArray(root.users)) {
    const users = root.users.filter(
      (u): u is Record<string, unknown> =>
        !!u && typeof u === "object" && !Array.isArray(u)
    )
    // Without twid, only an unambiguous single-account list identifies the
    // signed-in user; never guess between several.
    const match = twidUserId
      ? users.find(
          (u) =>
            idString(u.user_id) === twidUserId ||
            idString(u.id_str) === twidUserId
        )
      : users.length === 1
        ? users[0]
        : undefined
    if (!match) return null
    record = match
  }
  const username = nonEmptyString(record.screen_name)
  if (!username) return null
  const id =
    idString(record.id_str) ||
    idString(record.user_id) ||
    idString(record.id) ||
    twidUserId ||
    ""
  if (!id) return null
  if (twidUserId && id !== twidUserId) return null
  const name = nonEmptyString(record.name) || username
  const profileImageUrl =
    nonEmptyString(record.profile_image_url_https) ||
    nonEmptyString(record.avatar_image_url)
  return {
    id,
    username,
    name,
    ...(profileImageUrl ? { profileImageUrl } : {}),
  }
}

function buildXWebAuthHeaders(
  cookies: Readonly<Record<string, string>>,
  extra?: Record<string, string>,
  userAgent?: string
): Headers {
  const headers = new Headers(extra)
  // x.com's web routes expect the same request shape its own web client
  // sends; Node fetch otherwise identifies itself as "node" with no origin.
  if (userAgent && !headers.has("User-Agent")) {
    headers.set("User-Agent", userAgent)
  }
  if (!headers.has("Origin")) headers.set("Origin", "https://x.com")
  if (!headers.has("Referer")) headers.set("Referer", "https://x.com/")
  if (!headers.has("x-twitter-client-language")) {
    headers.set("x-twitter-client-language", "en")
  }
  const cookieHeader = buildXCookieHeader(cookies)
  if (!cookieHeader || !cookies.ct0) {
    throw new XLocalAuthError("not_connected")
  }
  headers.set("Cookie", cookieHeader)
  headers.set("x-csrf-token", cookies.ct0)
  headers.set("x-twitter-auth-type", "OAuth2Session")
  headers.set("x-twitter-active-user", "yes")
  if (!headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${X_WEB_PUBLIC_BEARER}`)
  }
  return headers
}

export class XLocalAuthManager {
  private readonly vault: XLocalVault
  private readonly runSignIn: () => Promise<XLocalSignInResult>
  private readonly cancelSignInImpl: () => void
  private readonly lookupProfile?: typeof lookupRenderedXProfile
  private readonly fetchImpl: XLocalAuthFetch
  private readonly logError: (message: string, error?: unknown) => void
  private readonly now: () => number
  private readonly canPromptUserPresence: () => boolean
  private readonly promptUserPresence: (reason: string) => Promise<void>
  private readonly confirmPolicyDowngrade: (reason: string) => Promise<void>
  private readonly profileLookupUrls: readonly string[]
  private readonly userAgent: string | undefined
  private readonly logoutUrl: string

  private pendingSignIn = false
  private sessionGeneration = 0
  private activeAbortController = new AbortController()
  private readonly activeMediaPresenceGrants = new Map<
    XMediaPresenceGrant,
    AbortSignal
  >()
  private stopped = false

  constructor(options: XLocalAuthManagerOptions) {
    this.vault = options.vault
    this.runSignIn = options.runSignIn ?? (() => signInToXLocal())
    this.cancelSignInImpl =
      options.cancelSignIn ?? (() => cancelXLocalSignIn("closed"))
    this.lookupProfile = options.lookupProfile
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init))
    this.logError = options.logError ?? (() => undefined)
    this.now = options.now ?? (() => Date.now())
    this.canPromptUserPresence = options.canPromptUserPresence ?? (() => false)
    this.promptUserPresence =
      options.promptUserPresence ??
      (async () => {
        throw new XLocalAuthError("user_presence_unavailable")
      })
    this.confirmPolicyDowngrade =
      options.confirmPolicyDowngrade ??
      (async (reason: string) => {
        if (!this.safeCanPromptUserPresence()) {
          throw new XLocalAuthError("user_presence_unavailable")
        }
        await this.promptUserPresence(reason)
      })
    this.profileLookupUrls = options.profileLookupUrls ?? X_PROFILE_LOOKUP_URLS
    this.userAgent = options.userAgent
    this.logoutUrl = options.logoutUrl ?? X_LOGOUT_URL
  }

  private readonly senderControllers = new Map<string, AbortController>()
  private readonly sender = new AsyncLocalStorage<{
    id: string
    signal: AbortSignal
  }>()

  // Default-session operations are invalidated whenever the default changes.
  // An explicitly selected sender survives changes to unrelated accounts.
  private resetActionKillSwitch(reason: string, changedId?: string): void {
    this.sessionGeneration++
    const previous = this.activeAbortController
    this.activeAbortController = new AbortController()
    previous.abort(new Error(reason))
    for (const [id, controller] of this.senderControllers) {
      if (changedId === id || this.stopped || reason === "x_sign_out") {
        this.senderControllers.delete(id)
        controller.abort(new Error(reason))
      }
    }
    for (const [grant, signal] of this.activeMediaPresenceGrants) {
      if (signal.aborted) this.activeMediaPresenceGrants.delete(grant)
    }
  }

  withSender<T>(id: string, action: () => Promise<T>): Promise<T> {
    if (this.sender.getStore()?.signal.aborted)
      return Promise.reject(new XLocalAuthError("cancelled"))
    const controller = this.senderControllers.get(id) ?? new AbortController()
    this.senderControllers.set(id, controller)
    return this.sender.run({ id, signal: controller.signal }, action)
  }

  private actionSignal(): AbortSignal {
    const signal =
      this.sender.getStore()?.signal ?? this.activeAbortController.signal
    if (signal.aborted) throw new XLocalAuthError("cancelled")
    return signal
  }

  private currentRecord(
    snapshot = this.vault.snapshot()
  ): XLocalSessionRecord | null {
    const scope = this.sender.getStore()
    if (!scope) return snapshot.active
    if (scope.signal.aborted) return null
    return (
      snapshot.records.find((record) => record.account.id === scope.id) ?? null
    )
  }

  selectAccount(id: string): XLocalConnectionStatus {
    if (this.stopped || this.pendingSignIn || !this.vault.select(id))
      throw new XLocalAuthError("not_connected")
    this.resetActionKillSwitch("x_account_changed")
    return this.status()
  }

  private readonly handles = new Map<
    string,
    { username?: string; retryAt: number; pending?: Promise<void> }
  >()

  // Keep display metadata separate from the vault and the write ledger.
  // Multiple cards often request status simultaneously.
  async statusWithHandles(options?: {
    forReply: boolean
  }): Promise<XLocalConnectionStatus> {
    const initial = this.status()
    const pending: Promise<void>[] = []
    const signal = this.activeAbortController.signal
    for (const account of initial.accounts ?? []) {
      if (!isXIdPlaceholderUsername(account.username) || this.stopped) continue
      if (options?.forReply && initial.account?.id !== account.id) continue
      const cached = this.handles.get(account.id)
      if (cached?.pending) {
        pending.push(cached.pending)
        continue
      }
      // Explicit replies bypass only negative entries. Authorization performs
      // a separate fresh check and never uses a display label as proof.
      if (
        cached &&
        cached.retryAt > this.now() &&
        (cached.username || !options?.forReply)
      )
        continue
      const lookup = publicXHandle(
        account.id,
        this.fetchImpl,
        signal,
        this.lookupProfile
      ).then((username) => {
        if (this.handles.get(account.id)?.pending !== lookup) return
        if (signal.aborted) this.handles.delete(account.id)
        else
          this.handles.set(account.id, {
            username,
            retryAt: this.now() + (username ? 900_000 : 30_000),
          })
      })
      this.handles.set(account.id, { pending: lookup, retryAt: 0 })
      pending.push(lookup)
    }
    if (!pending.length) return initial
    await Promise.all(pending)
    // Re-read so a concurrent disconnect or switch cannot resurrect old state.
    return this.status()
  }

  status(options?: { stored: boolean }): XLocalConnectionStatus {
    const vaultAvailable = this.vault.available()
    const storageBackend = this.vault.storageBackend()
    const userPresenceSupported = this.safeCanPromptUserPresence()
    const snapshot = this.vault.snapshot()
    const display = (account: XLocalAccountMetadata) => {
      const cached = this.handles.get(account.id)
      return !options?.stored &&
        isXIdPlaceholderUsername(account.username) &&
        cached?.username &&
        cached.retryAt > this.now()
        ? { ...account, username: cached.username }
        : { ...account }
    }
    const accounts = snapshot.records.map(({ account, policy }) => ({
      ...display(account),
      policy,
    }))
    const record = this.currentRecord(snapshot)
    if (!record) {
      return {
        connected: false,
        vaultAvailable,
        storageBackend,
        pendingAuth: this.pendingSignIn,
        userPresenceSupported,
        accounts,
        account: null,
        connectedAt: null,
        policy: { ...DEFAULT_X_LOCAL_POLICY },
      }
    }
    return {
      connected: true,
      vaultAvailable,
      storageBackend,
      pendingAuth: this.pendingSignIn,
      userPresenceSupported,
      accounts,
      account: display(record.account),
      connectedAt: record.connectedAt,
      policy: { ...record.policy },
    }
  }

  getSessionPolicy(): XLocalSessionPolicy {
    const record = this.vault.available() ? this.currentRecord() : null
    return record ? { ...record.policy } : { ...DEFAULT_X_LOCAL_POLICY }
  }

  private safeCanPromptUserPresence(): boolean {
    try {
      return this.canPromptUserPresence()
    } catch {
      return false
    }
  }

  cancelPendingConnect(): boolean {
    if (!this.pendingSignIn) return false
    this.cancelSignInImpl()
    return true
  }

  async connect(): Promise<XLocalConnectionStatus> {
    if (this.stopped) {
      throw new XLocalAuthError("stopped", "App is shutting down.")
    }
    if (!this.vault.available()) {
      throw new XLocalAuthError(
        "unavailable",
        "OS keychain encryption is unavailable on this computer."
      )
    }
    if (this.pendingSignIn) {
      throw new XLocalAuthError(
        "already_in_progress",
        "An X sign-in window is already open."
      )
    }

    for (const url of this.profileLookupUrls) assertAllowedXWebUrl(url)

    const connectGeneration = this.sessionGeneration
    this.pendingSignIn = true
    try {
      const signInResult = await this.runSignIn()
      if (!signInResult.ok) {
        if (signInResult.code === "timeout") {
          throw new XLocalAuthError("timeout")
        }
        if (
          signInResult.code === "closed" ||
          signInResult.code === "superseded"
        ) {
          throw new XLocalAuthError("cancelled")
        }
        throw new XLocalAuthError("failed")
      }

      if (this.stopped || connectGeneration !== this.sessionGeneration) {
        throw new XLocalAuthError("cancelled")
      }

      const account = await this.resolveConnectedAccount(signInResult.cookies)

      if (this.stopped || connectGeneration !== this.sessionGeneration) {
        throw new XLocalAuthError("cancelled")
      }

      const record: XLocalSessionRecord = {
        cookies: { ...signInResult.cookies },
        connectedAt: new Date(this.now()).toISOString(),
        account,
        policy: this.vault
          .readAll()
          .find((item) => item.account.id === account.id)?.policy ?? {
          ...DEFAULT_X_LOCAL_POLICY,
        },
      }
      this.vault.save(record)
      this.resetActionKillSwitch("x_connected", account.id)
      this.pendingSignIn = false
      return this.status()
    } finally {
      this.pendingSignIn = false
    }
  }

  async updatePolicy(
    patch: XLocalPolicyPatch
  ): Promise<XLocalConnectionStatus> {
    if (this.stopped) {
      throw new XLocalAuthError("stopped")
    }
    if (!this.vault.available()) {
      throw new XLocalAuthError("unavailable")
    }
    const generation = this.sessionGeneration
    const existing = this.vault.read()
    if (
      !existing ||
      (patch.accountId !== undefined && existing.account.id !== patch.accountId)
    ) {
      throw new XLocalAuthError("not_connected")
    }

    const nextRequirePresence =
      typeof patch.requireUserPresence === "boolean"
        ? patch.requireUserPresence
        : existing.policy.requireUserPresence
    if (nextRequirePresence && !this.safeCanPromptUserPresence()) {
      throw new XLocalAuthError(
        "user_presence_unavailable",
        process.platform === "darwin"
          ? "Hardware-backed user presence (Touch ID) is not available on this device."
          : "Hardware-backed user presence is not available on this device."
      )
    }

    const nextApprovalMode: XWriteApprovalMode =
      patch.writeApprovalMode === "allow_autonomous" ||
      patch.writeApprovalMode === "always_ask"
        ? patch.writeApprovalMode
        : existing.policy.writeApprovalMode

    const weakensPresence =
      existing.policy.requireUserPresence && !nextRequirePresence
    const weakensApproval =
      existing.policy.writeApprovalMode === "always_ask" &&
      nextApprovalMode === "allow_autonomous"

    // Always require out-of-renderer confirmation (biometrics when available,
    // native OS dialog otherwise) before weakening either write-approval or
    // user-presence protections so a compromised renderer cannot silently
    // enable autonomous writes or disable Touch ID.
    if (weakensPresence || weakensApproval) {
      try {
        await this.confirmPolicyDowngrade("change X session security settings")
      } catch (err) {
        if (err instanceof XLocalAuthError) throw err
        throw new XLocalAuthError("user_presence_denied")
      }
    }

    if (this.stopped || generation !== this.sessionGeneration) {
      throw new XLocalAuthError("cancelled")
    }

    const latest = this.vault.read()
    if (!latest) {
      throw new XLocalAuthError("not_connected")
    }

    this.vault.save({
      ...latest,
      policy: {
        requireUserPresence: nextRequirePresence,
        writeApprovalMode: nextApprovalMode,
      },
    })
    return this.status()
  }

  private async resolveConnectedAccount(
    cookies: Readonly<Record<string, string>>
  ): Promise<XLocalAccountMetadata> {
    const twidUserId = extractUserIdFromTwid(cookies.twid)
    // Bind every lookup to the kill switch that was live when the lookup
    // started: disconnect/sign-out replace the controller and abort this one,
    // and no further route may receive the captured cookies after that.
    const signal = this.activeAbortController.signal
    let sawAuthRejection = false
    // The twid fallback needs X to have answered at least once, and nothing
    // it answered may contradict the session it just issued.
    let sawHttpResponse = false
    let sawContradictingAccount = false
    // 429/5xx/network failures say nothing about whether the routes are gone;
    // only fall back when every failure was a route-level refusal.
    let sawTransientFailure = false
    for (const url of this.profileLookupUrls) {
      if (signal.aborted) throw new XLocalAuthError("cancelled")
      const endpoint = assertAllowedXWebUrl(url)
      const route = endpoint.hostname + endpoint.pathname
      let response: Response
      try {
        response = await this.fetchImpl(endpoint.toString(), {
          method: "GET",
          headers: buildXWebAuthHeaders(
            cookies,
            { Accept: "application/json" },
            this.userAgent
          ),
          signal,
        })
      } catch (error) {
        if (error instanceof XLocalAuthError) throw error
        if (signal.aborted) {
          throw new XLocalAuthError("cancelled")
        }
        // Never log raw errors: they can echo request headers.
        this.logError(`X local profile lookup failed (${route})`)
        sawTransientFailure = true
        continue
      }
      sawHttpResponse = true
      if (!response.ok) {
        // Never log raw response body or cookies.
        this.logError(
          `X local profile lookup returned HTTP ${response.status} (${route})`
        )
        // Release the connection before trying the next route.
        await response.body?.cancel().catch(() => undefined)
        if (response.status === 401 || response.status === 403) {
          sawAuthRejection = true
        }
        if (response.status === 429 || response.status >= 500) {
          sawTransientFailure = true
        }
        // One host or route refusing (401/403/404) does not mean the
        // session is bad; the next lookup decides.
        continue
      }
      let body: unknown
      try {
        body = await response.json()
      } catch {
        this.logError(`X local profile lookup returned non-JSON (${route})`)
        continue
      }
      if (hasXAuthErrorCode(body)) sawAuthRejection = true
      const account = parseXProfileLookup(body, twidUserId)
      if (account) return account
      // An account id other than twid (with or without a handle) means the
      // session is not what sign-in captured; never paper over that with the
      // fallback.
      const namedId = lookupBodyAccountId(body)
      if (namedId && namedId !== twidUserId) sawContradictingAccount = true
      this.logError(`X local profile lookup had no usable account (${route})`)
    }

    if (sawAuthRejection) {
      throw new XLocalAuthError(
        "failed",
        "X rejected the captured session cookies; sign in again."
      )
    }
    // Every lookup route is gone or erroring, but X neither rejected the
    // session nor returned an account that disagrees with twid. The cookies
    // were issued by X moments ago in a real sign-in, so keep the session
    // under the twid id rather than failing the whole connection.
    const fallback =
      sawHttpResponse && !sawContradictingAccount && !sawTransientFailure
        ? twidFallbackAccount(twidUserId)
        : null
    if (fallback) {
      if (signal.aborted) throw new XLocalAuthError("cancelled")
      this.logError(
        "X local profile lookups all failed; connected with the twid account id"
      )
      return fallback
    }
    throw new XLocalAuthError(
      "failed",
      "Could not verify the X account; check your connection and try again."
    )
  }

  /**
   * One-tap disconnect:
   * 1. Immediately aborts every in-flight local X request & cancels sign-in.
   * 2. Calls X's session logout endpoint (`POST https://x.com/i/api/1.1/account/logout.json`)
   *    directly from this device to invalidate the session on X.
   * 3. Unconditionally wipes the local keychain vault even if offline.
   */
  async disconnect(accountId?: string): Promise<XLocalDisconnectResult> {
    const record = this.vault.read()
    if (accountId !== undefined && record?.account.id !== accountId)
      throw new XLocalAuthError("not_connected")
    this.resetActionKillSwitch("x_disconnected", record?.account.id)
    this.cancelPendingConnect()

    if (record) {
      this.handles.delete(record.account.id)
      this.vault.remove(record.account.id)
    }
    let revokedRemotely = record !== null
    let revokeErrorCode: string | undefined

    try {
      if (record) {
        const logoutEndpoint = assertAllowedXWebUrl(this.logoutUrl)
        const ok = await this.revokeWebSession(logoutEndpoint, record.cookies)
        if (!ok) {
          revokedRemotely = false
          revokeErrorCode = "logout_http_failed"
        }
      }
    } catch {
      this.logError("X session logout failed; local cookies still deleted")
      revokedRemotely = false
      revokeErrorCode = "logout_network_error"
    }

    return {
      disconnected: true,
      revokedRemotely,
      ...(revokeErrorCode ? { revokeErrorCode } : {}),
    }
  }

  private async revokeWebSession(
    logoutEndpoint: URL,
    cookies: Readonly<Record<string, string>>
  ): Promise<boolean> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), REVOKE_TIMEOUT_MS)
    try {
      const response = await this.fetchImpl(logoutEndpoint.toString(), {
        method: "POST",
        headers: buildXWebAuthHeaders(
          cookies,
          {
            "Content-Type": "application/x-www-form-urlencoded",
            Accept: "application/json",
          },
          this.userAgent
        ),
        body: "",
        signal: controller.signal,
      })
      if (!response.ok) {
        this.logError(`X session logout returned HTTP ${response.status}`)
        return false
      }
      return true
    } catch {
      this.logError("X session logout failed due to network error")
      return false
    } finally {
      clearTimeout(timer)
    }
  }

  async authorizeBrowserReply(
    userApproved: boolean,
    expectedHandle: string,
    presenceReason: string
  ) {
    const signal = this.actionSignal()
    const record = this.currentRecord()
    if (!record || this.stopped) throw new XLocalAuthError("not_connected")
    if (!userApproved) throw new XLocalAuthError("approval_required")
    const handle = await publicXHandle(
      record.account.id,
      this.fetchImpl,
      signal,
      this.lookupProfile
    )
    if (signal.aborted) throw new XLocalAuthError("cancelled")
    if (!handle)
      throw new XLocalAuthError(
        "failed",
        "X did not return a verifiable profile for the selected account. Nothing was sent. Try again later."
      )
    if (handle.toLowerCase() !== expectedHandle.toLowerCase()) {
      this.handles.delete(record.account.id)
      throw new XLocalAuthError(
        "failed",
        "The selected X account label changed. Check the sender and approve again. Nothing was sent."
      )
    }
    const presence = await this.authorizeLocalMutation({
      userApproved,
      presenceReason,
    })
    const check = () => {
      const current = this.currentRecord()
      if (
        this.stopped ||
        signal.aborted ||
        current?.account.id !== record.account.id ||
        (current.policy.requireUserPresence && !presence)
      )
        throw new XLocalAuthError("cancelled")
    }
    check()
    return { handle, signal, check }
  }

  private async authorizeLocalMutation(
    options: XMediaPresenceSessionOptions
  ): Promise<AbortSignal | undefined> {
    if (this.stopped) {
      throw new XLocalAuthError("stopped")
    }
    const actionSignal = this.actionSignal()
    const record = this.currentRecord()
    if (!record) {
      throw new XLocalAuthError("not_connected")
    }
    if (
      record.policy.writeApprovalMode === "always_ask" &&
      !options.userApproved
    ) {
      throw new XLocalAuthError(
        "approval_required",
        "X write approval is required before this request can run."
      )
    }

    if (!record.policy.requireUserPresence) {
      // Do not register an unprompted grant: if requireUserPresence is turned
      // on mid-upload, subsequent requests must still prompt.
      return undefined
    }

    if (!this.safeCanPromptUserPresence()) {
      throw new XLocalAuthError("user_presence_unavailable")
    }
    try {
      await this.promptUserPresence(
        options.presenceReason ?? "upload media to X from Ditto"
      )
    } catch (err) {
      if (err instanceof XLocalAuthError) throw err
      throw new XLocalAuthError("user_presence_denied")
    }

    if (this.stopped || actionSignal.aborted) {
      throw new XLocalAuthError("cancelled")
    }

    return actionSignal
  }

  /**
   * Main-process-only helper that prompts hardware user presence once for a
   * single multi-chunk X media upload session (INIT / APPEND* / FINALIZE /
   * metadata / subtitles). The returned grant is valid ONLY for
   * `upload.x.com` / `upload.twitter.com` `/i/media/*` endpoints during the
   * current session generation and MUST be released in a `finally` block.
   */
  async beginMediaUploadPresenceSession(
    options: XMediaPresenceSessionOptions = {}
  ): Promise<XMediaPresenceGrant> {
    const actionSignal = await this.authorizeLocalMutation(options)
    if (!actionSignal) return Object.freeze({ release: () => undefined })
    if (actionSignal.aborted) throw new XLocalAuthError("cancelled")

    const grant: XMediaPresenceGrant = Object.freeze({
      release: () => {
        this.activeMediaPresenceGrants.delete(grant)
      },
    })
    this.activeMediaPresenceGrants.set(grant, actionSignal)
    return grant
  }

  /**
   * Main-process-only boundary for sibling local X write/media/DM actions.
   * Never exposed over IPC: session cookies stay inside Electron main process,
   * requests are strictly restricted to allowed X hosts, optional hardware user
   * presence is enforced when enabled by the user, and disconnecting or
   * quitting immediately aborts any in-flight request.
   */
  async executeAuthorizedXRequest(
    options: XAuthorizedRequestOptions
  ): Promise<Response> {
    if (this.stopped) {
      throw new XLocalAuthError("stopped")
    }
    const targetUrl = assertAllowedXWebUrl(options.url)
    const actionSignal = this.actionSignal()
    const record = this.currentRecord()
    if (!record) {
      throw new XLocalAuthError("not_connected")
    }

    const isMutating =
      options.mutating === true ||
      (options.method !== undefined &&
        !["GET", "HEAD", "OPTIONS"].includes(options.method.toUpperCase()))

    if (
      isMutating &&
      record.policy.writeApprovalMode === "always_ask" &&
      !options.userApproved
    ) {
      throw new XLocalAuthError(
        "approval_required",
        "X write approval is required before this request can run."
      )
    }

    if (isMutating && record.policy.requireUserPresence) {
      const hasValidMediaGrant =
        options.presenceGrant !== undefined &&
        this.activeMediaPresenceGrants.get(options.presenceGrant) ===
          actionSignal &&
        isMediaUploadPresenceEndpoint(targetUrl)

      if (!hasValidMediaGrant) {
        if (!this.safeCanPromptUserPresence()) {
          throw new XLocalAuthError("user_presence_unavailable")
        }
        try {
          await this.promptUserPresence(
            options.presenceReason ?? "approve an X action from Ditto"
          )
        } catch (err) {
          if (err instanceof XLocalAuthError) throw err
          throw new XLocalAuthError("user_presence_denied")
        }
      }
    }

    if (this.stopped || actionSignal.aborted) {
      throw new XLocalAuthError("cancelled")
    }

    const combinedSignal = options.signal
      ? AbortSignal.any([actionSignal, options.signal])
      : actionSignal

    const headers = buildXWebAuthHeaders(
      record.cookies,
      options.headers,
      this.userAgent
    )

    return this.fetchImpl(targetUrl.toString(), {
      method: options.method ?? "GET",
      headers,
      body: options.body,
      signal: combinedSignal,
    })
  }

  /**
   * Main-process-only helper for sibling local browser executors (e.g. running
   * GraphQL / PIN-encrypted DMs inside an isolated browser context). Never
   * exposed over IPC.
   */
  readSessionCookiesForMainProcess(): Readonly<Record<string, string>> | null {
    if (this.stopped) return null
    const record = this.currentRecord()
    return record ? { ...record.cookies } : null
  }

  /**
   * Immediately aborts in-flight local X actions, cancels any open sign-in, and
   * synchronously wipes the local Keychain vault so sign-out / account-switch
   * IPC returns without waiting on network I/O, while dispatching best-effort
   * session logout to `x.com` in the background.
   */
  clearForSignOut(): Promise<void> {
    this.handles.clear()
    this.resetActionKillSwitch("x_sign_out")
    this.cancelPendingConnect()
    const records = this.vault.readAll()
    this.vault.clear()
    for (const record of records) {
      try {
        const logoutEndpoint = assertAllowedXWebUrl(this.logoutUrl)
        void this.revokeWebSession(logoutEndpoint, record.cookies).catch(() => {
          // Best-effort remote logout; local vault is already wiped.
        })
      } catch {
        // Local vault is already wiped.
      }
    }
    return Promise.resolve()
  }

  shutdown(): void {
    this.handles.clear()
    this.stopped = true
    this.resetActionKillSwitch("app_quit")
    this.cancelPendingConnect()
  }
}

export type XLocalAuthIpcResult =
  | {
      ok: true
      value: XLocalConnectionStatus | XLocalDisconnectResult | boolean
    }
  | { ok: false; code: XLocalAuthErrorCode | "unauthorized" }

export interface RegisterXLocalAuthOptions {
  readonly trustedSender: (event: IpcMainInvokeEvent) => boolean
  readonly isQuitting: () => boolean
  readonly logError: (message: string, error?: unknown) => void
  readonly registerSignInWebContents?: (contents: WebContents) => void
  readonly getParentWindow?: () => BrowserWindow | null
  readonly cipher?: SecretCipher
}

function browserUserAgent(): string | undefined {
  try {
    return stripEmbeddedBrowserTokens(
      electronSession.defaultSession.getUserAgent()
    )
  } catch {
    return undefined
  }
}

export function registerXLocalAuth(
  options: RegisterXLocalAuthOptions
): XLocalAuthManager {
  const vault = new XLocalVault(
    join(app.getPath("userData"), X_LOCAL_VAULT_DIR),
    options.cipher ?? safeStorage
  )

  const canPromptTouchID = (): boolean => {
    if (process.platform !== "darwin") return false
    try {
      return systemPreferences.canPromptTouchID()
    } catch {
      return false
    }
  }

  const promptTouchID = async (reason: string): Promise<void> => {
    if (!canPromptTouchID()) {
      throw new XLocalAuthError("user_presence_unavailable")
    }
    try {
      await systemPreferences.promptTouchID(reason)
    } catch {
      throw new XLocalAuthError("user_presence_denied")
    }
  }

  const confirmPolicyDowngrade = async (reason: string): Promise<void> => {
    if (canPromptTouchID()) {
      await promptTouchID(reason)
      return
    }
    const parent = options.getParentWindow?.() ?? null
    const dialogOptions = {
      type: "warning" as const,
      buttons: ["Cancel", "Confirm"],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
      title: "Confirm X Security Change",
      message: `Allow Ditto to ${reason}?`,
      detail:
        "Weakening X write approval or Touch ID settings allows actions to run with fewer confirmation prompts on this computer.",
    }
    const result =
      parent && !parent.isDestroyed()
        ? await dialog.showMessageBox(parent, dialogOptions)
        : await dialog.showMessageBox(dialogOptions)
    if (result.response !== 1) {
      throw new XLocalAuthError("user_presence_denied")
    }
  }

  const manager = new XLocalAuthManager({
    vault,
    lookupProfile: lookupRenderedXProfile,
    runSignIn: () =>
      signInToXLocal({
        registerWebContents: options.registerSignInWebContents,
        parent: options.getParentWindow?.() ?? null,
        logError: options.logError,
      }),
    cancelSignIn: () => cancelXLocalSignIn("closed"),
    logError: options.logError,
    canPromptUserPresence: canPromptTouchID,
    promptUserPresence: promptTouchID,
    confirmPolicyDowngrade,
    userAgent: browserUserAgent(),
  })

  ipcMain.handle(
    X_LOCAL_AUTH_CHANNEL,
    async (
      event,
      method: unknown,
      payload?: unknown
    ): Promise<XLocalAuthIpcResult> => {
      if (options.isQuitting() || !options.trustedSender(event)) {
        return { ok: false, code: "unauthorized" }
      }
      const req =
        payload && typeof payload === "object" && !Array.isArray(payload)
          ? (payload as {
              accountId?: unknown
              requireUserPresence?: unknown
              writeApprovalMode?: unknown
            })
          : {}

      try {
        switch (method) {
          case "status":
            return { ok: true, value: await manager.statusWithHandles() }
          case "select-account":
            if (typeof payload !== "string")
              return { ok: false, code: "failed" }
            manager.selectAccount(payload)
            return { ok: true, value: await manager.statusWithHandles() }
          case "connect":
            await manager.connect()
            return { ok: true, value: await manager.statusWithHandles() }
          case "cancel":
            return { ok: true, value: manager.cancelPendingConnect() }
          case "disconnect":
            return {
              ok: true,
              value: await manager.disconnect(
                typeof payload === "string" ? payload : undefined
              ),
            }
          case "update-policy":
            await manager.updatePolicy({
              ...(typeof req.accountId === "string"
                ? { accountId: req.accountId }
                : {}),
              ...(typeof req.requireUserPresence === "boolean"
                ? { requireUserPresence: req.requireUserPresence }
                : {}),
              ...(req.writeApprovalMode === "always_ask" ||
              req.writeApprovalMode === "allow_autonomous"
                ? { writeApprovalMode: req.writeApprovalMode }
                : {}),
            })
            return { ok: true, value: await manager.statusWithHandles() }
          default:
            return { ok: false, code: "unauthorized" }
        }
      } catch (error) {
        if (error instanceof XLocalAuthError) {
          return { ok: false, code: error.code }
        }
        options.logError("X local auth IPC failed")
        return { ok: false, code: "failed" }
      }
    }
  )

  return manager
}
