/**
 * Device-only X OAuth 2.0 PKCE authentication and token lifecycle for Ditto
 * Desktop (Electron main process).
 *
 * Security invariants:
 * - Public OAuth 2.0 PKCE client (`S256`); never embeds a client secret.
 * - Redirect is handled strictly on `127.0.0.1` loopback in the main process.
 * - Token exchange, refresh, profile lookup, and revocation talk directly to
 *   `https://api.x.com` ONLY (strict host allowlist refuses Ditto cloud or any
 *   other host).
 * - Tokens are sealed via `XLocalVault` (OS keychain / `safeStorage`) and NEVER
 *   cross IPC to the renderer or leave the user's device.
 * - One-tap disconnect, app quit, and Ditto sign-out immediately abort all
 *   in-flight local X requests, revoke tokens with X, and delete local storage.
 */
import { app, ipcMain, safeStorage } from "electron"
import type { IpcMainInvokeEvent } from "electron"
import { createHash, randomBytes, timingSafeEqual } from "node:crypto"
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http"
import type { AddressInfo } from "node:net"
import { join } from "node:path"
import type { SecretCipher } from "./localWallet"
import {
  X_LOCAL_VAULT_DIR,
  type XLocalAccountMetadata,
  type XLocalTokenRecord,
  XLocalVault,
  type XStorageBackendLabel,
} from "./xLocalVault"

export const X_LOCAL_AUTH_CHANNEL = "desktop:x-local-auth"

export const X_OAUTH_AUTHORIZE_URL = "https://x.com/i/oauth2/authorize"
export const X_OAUTH_TOKEN_URL = "https://api.x.com/2/oauth2/token"
export const X_OAUTH_REVOKE_URL = "https://api.x.com/2/oauth2/revoke"
export const X_USERS_ME_URL =
  "https://api.x.com/2/users/me?user.fields=profile_image_url,username,name"

export const X_LOCAL_DEFAULT_SCOPES = [
  "tweet.read",
  "tweet.write",
  "users.read",
  "media.write",
  "dm.read",
  "dm.write",
  "offline.access",
] as const

export const X_LOCAL_AUTH_TIMEOUT_MS = 5 * 60 * 1000
const CALLBACK_PATH = "/callback"
const TOKEN_REFRESH_SKEW_MS = 60_000
const REVOKE_TIMEOUT_MS = 10_000

const ALLOWED_X_API_HOSTS = new Set(["api.x.com", "upload.x.com"])

export type XLocalAuthErrorCode =
  | "unavailable"
  | "missing_client_id"
  | "cancelled"
  | "timeout"
  | "access_denied"
  | "state_mismatch"
  | "token_exchange_failed"
  | "profile_fetch_failed"
  | "not_connected"
  | "refresh_failed"
  | "disallowed_host"
  | "already_in_progress"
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
  readonly clientConfigured: boolean
  readonly account: XLocalAccountMetadata | null
  readonly scopes: readonly string[]
  readonly connectedAt: string | null
  readonly expiresAtMs: number | null
  readonly canRefresh: boolean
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

export interface XLocalAuthManagerOptions {
  readonly vault: XLocalVault
  readonly clientId?: string
  readonly loopbackPort?: number
  readonly openExternal: (url: string) => Promise<void>
  readonly fetchImpl?: XLocalAuthFetch
  readonly logError?: (message: string, error?: unknown) => void
  readonly now?: () => number
  readonly timeoutMs?: number
  /** Test-only override for PKCE randomness. */
  readonly createRandomBytes?: (length: number) => Buffer
  /**
   * Test-only override for X API base URLs (e.g. local mock server).
   * Production code never sets this and strictly enforces `ALLOWED_X_API_HOSTS`.
   */
  readonly allowInsecureTestHosts?: ReadonlySet<string>
  readonly authorizeUrl?: string
  readonly tokenUrl?: string
  readonly revokeUrl?: string
  readonly usersMeUrl?: string
}

export interface XAuthorizedRequestOptions {
  readonly url: string
  readonly method?: string
  readonly headers?: Record<string, string>
  readonly body?: BodyInit | null
  readonly signal?: AbortSignal
}

const DONE_PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>X connected to Ditto</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{font:16px system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;background:#0b1220;color:#e6edf7}main{text-align:center;padding:24px;max-width:420px}</style>
</head><body><main><h1>X connected</h1><p>Your token stays in this computer&rsquo;s keychain and is never sent to Ditto servers. You can close this tab and return to Ditto.</p></main></body></html>`

const ERROR_PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>X connection cancelled</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{font:16px system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;background:#0b1220;color:#e6edf7}main{text-align:center;padding:24px;max-width:420px}</style>
</head><body><main><h1>X was not connected</h1><p>Return to Ditto to try again. You can close this tab.</p></main></body></html>`

export function generatePkceChallenge(verifier: string): string {
  return createHash("sha256").update(verifier, "ascii").digest("base64url")
}

export function assertAllowedXApiUrl(
  rawUrl: string,
  allowInsecureTestHosts?: ReadonlySet<string>
): URL {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw new XLocalAuthError("disallowed_host", "Invalid X API URL.")
  }
  const host = parsed.hostname.toLowerCase()
  if (allowInsecureTestHosts?.has(host)) {
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new XLocalAuthError(
        "disallowed_host",
        "Unsupported protocol for test X API URL."
      )
    }
    return parsed
  }
  if (parsed.protocol !== "https:" || !ALLOWED_X_API_HOSTS.has(host)) {
    throw new XLocalAuthError(
      "disallowed_host",
      `Refused to transmit X OAuth credentials to non-X host: ${host}`
    )
  }
  return parsed
}

function sameSecret(expected: string, actual: string): boolean {
  const a = Buffer.from(expected, "utf8")
  const b = Buffer.from(actual, "utf8")
  return a.length === b.length && timingSafeEqual(a, b)
}

function replyHtml(
  response: ServerResponse,
  status: number,
  body: string
): void {
  response.writeHead(status, {
    "Cache-Control": "no-store",
    "Content-Type": "text/html; charset=utf-8",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
  })
  response.end(body)
}

function replyText(
  response: ServerResponse,
  status: number,
  body: string
): void {
  response.writeHead(status, {
    "Cache-Control": "no-store",
    "Content-Type": "text/plain; charset=utf-8",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
  })
  response.end(body)
}

interface PendingAuthFlow {
  cancel: (code?: "cancelled" | "stopped") => void
}

interface XTokenResponse {
  access_token?: unknown
  refresh_token?: unknown
  token_type?: unknown
  expires_in?: unknown
  scope?: unknown
}

interface XUsersMeResponse {
  data?: {
    id?: unknown
    username?: unknown
    name?: unknown
    profile_image_url?: unknown
  }
}

export class XLocalAuthManager {
  private readonly vault: XLocalVault
  private readonly fetchImpl: XLocalAuthFetch
  private readonly openExternal: (url: string) => Promise<void>
  private readonly logError: (message: string, error?: unknown) => void
  private readonly now: () => number
  private readonly timeoutMs: number
  private readonly createRandomBytes: (length: number) => Buffer
  private readonly allowInsecureTestHosts?: ReadonlySet<string>
  private readonly authorizeUrl: string
  private readonly tokenUrl: string
  private readonly revokeUrl: string
  private readonly usersMeUrl: string
  private readonly configuredClientId: string
  private readonly loopbackPort: number

  private pendingFlow: PendingAuthFlow | null = null
  private sessionGeneration = 0
  private activeAbortController = new AbortController()
  private stopped = false

  constructor(options: XLocalAuthManagerOptions) {
    this.vault = options.vault
    this.configuredClientId = (options.clientId ?? "").trim()
    this.loopbackPort =
      typeof options.loopbackPort === "number" &&
      Number.isInteger(options.loopbackPort) &&
      options.loopbackPort >= 0 &&
      options.loopbackPort <= 65535
        ? options.loopbackPort
        : 0
    this.openExternal = options.openExternal
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init))
    this.logError = options.logError ?? (() => undefined)
    this.now = options.now ?? (() => Date.now())
    this.timeoutMs = options.timeoutMs ?? X_LOCAL_AUTH_TIMEOUT_MS
    this.createRandomBytes = options.createRandomBytes ?? randomBytes
    this.allowInsecureTestHosts = options.allowInsecureTestHosts
    this.authorizeUrl = options.authorizeUrl ?? X_OAUTH_AUTHORIZE_URL
    this.tokenUrl = options.tokenUrl ?? X_OAUTH_TOKEN_URL
    this.revokeUrl = options.revokeUrl ?? X_OAUTH_REVOKE_URL
    this.usersMeUrl = options.usersMeUrl ?? X_USERS_ME_URL
  }

  private resolveClientId(override?: string): string {
    const candidate = (override ?? this.configuredClientId).trim()
    if (!candidate) {
      throw new XLocalAuthError(
        "missing_client_id",
        "X OAuth client ID is not configured for this build."
      )
    }
    return candidate
  }

  private resetActionKillSwitch(reason: string): void {
    this.sessionGeneration += 1
    const previous = this.activeAbortController
    this.activeAbortController = new AbortController()
    previous.abort(new Error(reason))
  }

  status(clientIdOverride?: string): XLocalConnectionStatus {
    const vaultAvailable = this.vault.available()
    const storageBackend = this.vault.storageBackend()
    const record = vaultAvailable ? this.vault.read() : null
    const clientConfigured = Boolean(
      (clientIdOverride ?? this.configuredClientId).trim()
    )
    if (!record) {
      return {
        connected: false,
        vaultAvailable,
        storageBackend,
        pendingAuth: this.pendingFlow !== null,
        clientConfigured,
        account: null,
        scopes: [],
        connectedAt: null,
        expiresAtMs: null,
        canRefresh: false,
      }
    }
    return {
      connected: true,
      vaultAvailable,
      storageBackend,
      pendingAuth: this.pendingFlow !== null,
      clientConfigured,
      account: { ...record.account },
      scopes: [...record.scopes],
      connectedAt: record.connectedAt,
      expiresAtMs: record.expiresAtMs,
      canRefresh: Boolean(record.refreshToken),
    }
  }

  cancelPendingConnect(): boolean {
    if (!this.pendingFlow) return false
    const active = this.pendingFlow
    this.pendingFlow = null
    active.cancel("cancelled")
    return true
  }

  async connect(options?: {
    readonly clientId?: string
    readonly scopes?: readonly string[]
  }): Promise<XLocalConnectionStatus> {
    if (this.stopped) {
      throw new XLocalAuthError("stopped", "App is shutting down.")
    }
    if (!this.vault.available()) {
      throw new XLocalAuthError(
        "unavailable",
        "OS keychain encryption is unavailable on this computer."
      )
    }
    if (this.pendingFlow) {
      throw new XLocalAuthError(
        "already_in_progress",
        "An X sign-in is already waiting for confirmation in your browser."
      )
    }

    const clientId = this.resolveClientId(options?.clientId)
    const scopes =
      options?.scopes && options.scopes.length > 0
        ? [...options.scopes]
        : [...X_LOCAL_DEFAULT_SCOPES]

    // Ensure endpoints are X-owned before starting any browser handoff.
    assertAllowedXApiUrl(this.tokenUrl, this.allowInsecureTestHosts)
    assertAllowedXApiUrl(this.usersMeUrl, this.allowInsecureTestHosts)

    let codeVerifier = this.createRandomBytes(64).toString("base64url")
    const codeChallenge = generatePkceChallenge(codeVerifier)
    const state = this.createRandomBytes(32).toString("base64url")
    const connectGeneration = this.sessionGeneration

    try {
      const { code, redirectUri } = await this.awaitLoopbackCallback({
        clientId,
        scopes,
        state,
        codeChallenge,
      })

      if (this.stopped || connectGeneration !== this.sessionGeneration) {
        throw new XLocalAuthError("cancelled")
      }

      const tokenPayload = await this.exchangeAuthorizationCode({
        clientId,
        code,
        redirectUri,
        codeVerifier,
      })

      if (this.stopped || connectGeneration !== this.sessionGeneration) {
        throw new XLocalAuthError("cancelled")
      }

      const account = await this.fetchConnectedAccount(tokenPayload.accessToken)

      if (this.stopped || connectGeneration !== this.sessionGeneration) {
        throw new XLocalAuthError("cancelled")
      }

      const record: XLocalTokenRecord = {
        accessToken: tokenPayload.accessToken,
        refreshToken: tokenPayload.refreshToken,
        tokenType: tokenPayload.tokenType,
        scopes:
          tokenPayload.scopes.length > 0 ? tokenPayload.scopes : [...scopes],
        expiresAtMs: tokenPayload.expiresAtMs,
        connectedAt: new Date(this.now()).toISOString(),
        account,
      }
      this.vault.save(record)
      return this.status(clientId)
    } finally {
      // Clear reference to PKCE verifier immediately after exchange attempt.
      codeVerifier = ""
    }
  }

  private awaitLoopbackCallback(params: {
    readonly clientId: string
    readonly scopes: readonly string[]
    readonly state: string
    readonly codeChallenge: string
  }): Promise<{ code: string; redirectUri: string }> {
    return new Promise((resolve, reject) => {
      let settled = false
      let claimed = false
      let timer: ReturnType<typeof setTimeout> | undefined
      let server: Server | undefined

      const finish = (
        outcome:
          | { ok: true; code: string; redirectUri: string }
          | { ok: false; error: XLocalAuthError }
      ) => {
        if (settled) return
        settled = true
        if (timer) clearTimeout(timer)
        if (this.pendingFlow?.cancel === cancel) {
          this.pendingFlow = null
        }
        server?.close()
        server?.closeAllConnections()
        if (outcome.ok) {
          resolve({ code: outcome.code, redirectUri: outcome.redirectUri })
        } else {
          reject(outcome.error)
        }
      }

      const cancel = (code: "cancelled" | "stopped" = "cancelled") => {
        finish({ ok: false, error: new XLocalAuthError(code) })
      }
      this.pendingFlow = { cancel }

      let redirectUri = ""

      server = createServer(
        (request: IncomingMessage, response: ServerResponse) => {
          const parsed = new URL(request.url ?? "/", "http://127.0.0.1")
          if (request.method !== "GET" || parsed.pathname !== CALLBACK_PATH) {
            replyText(response, 404, "Not found")
            return
          }
          const receivedState = parsed.searchParams.get("state") ?? ""
          if (!sameSecret(params.state, receivedState)) {
            replyText(
              response,
              403,
              "Invalid or expired X authorization state. Return to Ditto and try again."
            )
            return
          }
          if (settled || claimed) {
            replyText(
              response,
              409,
              "This X authorization link was already used."
            )
            return
          }
          claimed = true

          const oauthError = parsed.searchParams.get("error")
          if (oauthError) {
            const fail = () =>
              finish({
                ok: false,
                error: new XLocalAuthError(
                  oauthError === "access_denied" ? "access_denied" : "failed",
                  `X authorization failed (${oauthError}).`
                ),
              })
            response.once("finish", fail).once("close", fail)
            replyHtml(response, 200, ERROR_PAGE)
            if (response.destroyed) fail()
            return
          }

          const code = (parsed.searchParams.get("code") ?? "").trim()
          if (!code || code.length > 4096) {
            const fail = () =>
              finish({
                ok: false,
                error: new XLocalAuthError(
                  "failed",
                  "X callback did not include an authorization code."
                ),
              })
            response.once("finish", fail).once("close", fail)
            replyHtml(response, 400, ERROR_PAGE)
            if (response.destroyed) fail()
            return
          }

          const succeed = () => finish({ ok: true, code, redirectUri })
          response.once("finish", succeed).once("close", succeed)
          replyHtml(response, 200, DONE_PAGE)
          if (response.destroyed) succeed()
        }
      )

      server.on("error", () => {
        this.logError("X local OAuth loopback listener failed")
        finish({
          ok: false,
          error: new XLocalAuthError(
            "failed",
            "Could not start local callback listener for X sign-in."
          ),
        })
      })

      server.listen(this.loopbackPort, "127.0.0.1", () => {
        if (settled) return
        const { port } = server!.address() as AddressInfo
        redirectUri = `http://127.0.0.1:${port}${CALLBACK_PATH}`

        const authUrl = new URL(this.authorizeUrl)
        authUrl.searchParams.set("response_type", "code")
        authUrl.searchParams.set("client_id", params.clientId)
        authUrl.searchParams.set("redirect_uri", redirectUri)
        authUrl.searchParams.set("scope", params.scopes.join(" "))
        authUrl.searchParams.set("state", params.state)
        authUrl.searchParams.set("code_challenge", params.codeChallenge)
        authUrl.searchParams.set("code_challenge_method", "S256")

        timer = setTimeout(() => {
          finish({ ok: false, error: new XLocalAuthError("timeout") })
        }, this.timeoutMs)

        this.openExternal(authUrl.toString()).catch(() => {
          this.logError("Failed to open system browser for X OAuth")
          finish({
            ok: false,
            error: new XLocalAuthError(
              "failed",
              "Could not open your browser to sign in to X."
            ),
          })
        })
      })
    })
  }

  private async exchangeAuthorizationCode(params: {
    readonly clientId: string
    readonly code: string
    readonly redirectUri: string
    readonly codeVerifier: string
  }): Promise<{
    accessToken: string
    refreshToken?: string
    tokenType: string
    expiresAtMs: number | null
    scopes: string[]
  }> {
    const tokenEndpoint = assertAllowedXApiUrl(
      this.tokenUrl,
      this.allowInsecureTestHosts
    )
    const body = new URLSearchParams({
      grant_type: "authorization_code",
      code: params.code,
      redirect_uri: params.redirectUri,
      client_id: params.clientId,
      code_verifier: params.codeVerifier,
    })

    let response: Response
    try {
      response = await this.fetchImpl(tokenEndpoint.toString(), {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: body.toString(),
        signal: this.activeAbortController.signal,
      })
    } catch {
      this.logError("X OAuth token exchange request failed")
      throw new XLocalAuthError("token_exchange_failed")
    }

    if (!response.ok) {
      // Never log raw response body: error diagnostics may echo credentials.
      this.logError(
        `X OAuth token exchange rejected with HTTP ${response.status}`
      )
      throw new XLocalAuthError("token_exchange_failed")
    }

    let parsed: XTokenResponse
    try {
      parsed = (await response.json()) as XTokenResponse
    } catch {
      this.logError("X OAuth token exchange returned unreadable JSON")
      throw new XLocalAuthError("token_exchange_failed")
    }

    const accessToken =
      typeof parsed.access_token === "string" ? parsed.access_token.trim() : ""
    if (!accessToken) {
      this.logError("X OAuth token exchange omitted access_token")
      throw new XLocalAuthError("token_exchange_failed")
    }

    const refreshToken =
      typeof parsed.refresh_token === "string" &&
      parsed.refresh_token.trim().length > 0
        ? parsed.refresh_token.trim()
        : undefined
    const tokenType =
      typeof parsed.token_type === "string" && parsed.token_type.trim()
        ? parsed.token_type.trim()
        : "bearer"
    const expiresInSeconds =
      typeof parsed.expires_in === "number" &&
      Number.isFinite(parsed.expires_in) &&
      parsed.expires_in > 0
        ? parsed.expires_in
        : null
    const expiresAtMs =
      expiresInSeconds !== null ? this.now() + expiresInSeconds * 1000 : null
    const scopes =
      typeof parsed.scope === "string"
        ? parsed.scope
            .split(/\s+/)
            .map((s) => s.trim())
            .filter(Boolean)
        : []

    return { accessToken, refreshToken, tokenType, expiresAtMs, scopes }
  }

  private async fetchConnectedAccount(
    accessToken: string
  ): Promise<XLocalAccountMetadata> {
    const profileEndpoint = assertAllowedXApiUrl(
      this.usersMeUrl,
      this.allowInsecureTestHosts
    )
    let response: Response
    try {
      response = await this.fetchImpl(profileEndpoint.toString(), {
        method: "GET",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: "application/json",
        },
        signal: this.activeAbortController.signal,
      })
    } catch {
      this.logError("X profile lookup request failed")
      throw new XLocalAuthError("profile_fetch_failed")
    }

    if (!response.ok) {
      this.logError(`X profile lookup rejected with HTTP ${response.status}`)
      throw new XLocalAuthError("profile_fetch_failed")
    }

    let parsed: XUsersMeResponse
    try {
      parsed = (await response.json()) as XUsersMeResponse
    } catch {
      this.logError("X profile lookup returned unreadable JSON")
      throw new XLocalAuthError("profile_fetch_failed")
    }

    const id = typeof parsed.data?.id === "string" ? parsed.data.id.trim() : ""
    const username =
      typeof parsed.data?.username === "string"
        ? parsed.data.username.trim()
        : ""
    const name =
      typeof parsed.data?.name === "string" ? parsed.data.name.trim() : username
    const profileImageUrl =
      typeof parsed.data?.profile_image_url === "string" &&
      parsed.data.profile_image_url.trim().length > 0
        ? parsed.data.profile_image_url.trim()
        : undefined

    if (!id || !username) {
      this.logError("X profile lookup returned incomplete user record")
      throw new XLocalAuthError("profile_fetch_failed")
    }

    return {
      id,
      username,
      name: name || username,
      ...(profileImageUrl ? { profileImageUrl } : {}),
    }
  }

  private async refreshStoredToken(
    record: XLocalTokenRecord,
    expectedGeneration: number
  ): Promise<XLocalTokenRecord> {
    if (!record.refreshToken) {
      throw new XLocalAuthError("refresh_failed")
    }
    const clientId = this.resolveClientId()
    const tokenEndpoint = assertAllowedXApiUrl(
      this.tokenUrl,
      this.allowInsecureTestHosts
    )
    const body = new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: record.refreshToken,
      client_id: clientId,
    })

    let response: Response
    try {
      response = await this.fetchImpl(tokenEndpoint.toString(), {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: body.toString(),
        signal: this.activeAbortController.signal,
      })
    } catch {
      this.logError("X OAuth token refresh request failed")
      throw new XLocalAuthError("refresh_failed")
    }

    if (!response.ok) {
      this.logError(
        `X OAuth token refresh rejected with HTTP ${response.status}`
      )
      throw new XLocalAuthError("refresh_failed")
    }

    let parsed: XTokenResponse
    try {
      parsed = (await response.json()) as XTokenResponse
    } catch {
      throw new XLocalAuthError("refresh_failed")
    }

    const accessToken =
      typeof parsed.access_token === "string" ? parsed.access_token.trim() : ""
    if (!accessToken) {
      throw new XLocalAuthError("refresh_failed")
    }
    const refreshToken =
      typeof parsed.refresh_token === "string" &&
      parsed.refresh_token.trim().length > 0
        ? parsed.refresh_token.trim()
        : record.refreshToken
    const expiresInSeconds =
      typeof parsed.expires_in === "number" &&
      Number.isFinite(parsed.expires_in) &&
      parsed.expires_in > 0
        ? parsed.expires_in
        : null
    const updated: XLocalTokenRecord = {
      ...record,
      accessToken,
      refreshToken,
      expiresAtMs:
        expiresInSeconds !== null
          ? this.now() + expiresInSeconds * 1000
          : record.expiresAtMs,
    }

    // Do not resurrect a vault cleared while refresh was in flight.
    if (this.stopped || expectedGeneration !== this.sessionGeneration) {
      throw new XLocalAuthError("cancelled")
    }
    this.vault.save(updated)
    return updated
  }

  /**
   * One-tap disconnect:
   * 1. Immediately stops all in-flight local X actions & cancels pending OAuth.
   * 2. Revokes both refresh_token and access_token directly with X.
   * 3. Unconditionally wipes the local keychain vault even if X is unreachable.
   */
  async disconnect(options?: {
    readonly clientId?: string
  }): Promise<XLocalDisconnectResult> {
    this.resetActionKillSwitch("x_disconnected")
    this.cancelPendingConnect()

    const record = this.vault.read()
    let revokedRemotely = true
    let revokeErrorCode: string | undefined

    try {
      if (record) {
        const clientId = (options?.clientId ?? this.configuredClientId).trim()
        const revokeEndpoint = assertAllowedXApiUrl(
          this.revokeUrl,
          this.allowInsecureTestHosts
        )
        const targets: {
          token: string
          hint: "refresh_token" | "access_token"
        }[] = []
        if (record.refreshToken) {
          targets.push({ token: record.refreshToken, hint: "refresh_token" })
        }
        targets.push({ token: record.accessToken, hint: "access_token" })

        if (!clientId) {
          revokedRemotely = false
          revokeErrorCode = "missing_client_id"
        } else {
          for (const target of targets) {
            const ok = await this.revokeSingleToken(
              revokeEndpoint,
              clientId,
              target.token,
              target.hint
            )
            if (!ok) {
              revokedRemotely = false
              revokeErrorCode = "revoke_http_failed"
            }
          }
        }
      }
    } catch {
      this.logError(
        "X token revocation failed; local credentials still deleted"
      )
      revokedRemotely = false
      revokeErrorCode = "revoke_network_error"
    } finally {
      // Unconditionally remove local secrets regardless of remote revoke status.
      this.vault.clear()
    }

    return {
      disconnected: true,
      revokedRemotely,
      ...(revokeErrorCode ? { revokeErrorCode } : {}),
    }
  }

  private async revokeSingleToken(
    revokeEndpoint: URL,
    clientId: string,
    token: string,
    hint: "refresh_token" | "access_token"
  ): Promise<boolean> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), REVOKE_TIMEOUT_MS)
    try {
      const body = new URLSearchParams({
        token,
        token_type_hint: hint,
        client_id: clientId,
      })
      const response = await this.fetchImpl(revokeEndpoint.toString(), {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: body.toString(),
        signal: controller.signal,
      })
      if (!response.ok) {
        this.logError(
          `X OAuth revoke (${hint}) returned HTTP ${response.status}`
        )
        return false
      }
      return true
    } catch {
      this.logError(`X OAuth revoke (${hint}) failed due to network error`)
      return false
    } finally {
      clearTimeout(timer)
    }
  }

  /**
   * Main-process-only boundary for future sibling local X write/media actions.
   * Never exposed over IPC: tokens stay inside this process, requests are
   * strictly restricted to allowed X API hosts, and disconnecting or quitting
   * immediately aborts any in-flight request.
   */
  async executeAuthorizedXRequest(
    options: XAuthorizedRequestOptions
  ): Promise<Response> {
    if (this.stopped) {
      throw new XLocalAuthError("stopped")
    }
    const targetUrl = assertAllowedXApiUrl(
      options.url,
      this.allowInsecureTestHosts
    )
    const generation = this.sessionGeneration
    let record = this.vault.read()
    if (!record) {
      throw new XLocalAuthError("not_connected")
    }

    if (
      record.expiresAtMs !== null &&
      record.expiresAtMs - this.now() <= TOKEN_REFRESH_SKEW_MS &&
      record.refreshToken
    ) {
      record = await this.refreshStoredToken(record, generation)
    }

    if (this.stopped || generation !== this.sessionGeneration) {
      throw new XLocalAuthError("cancelled")
    }

    const combinedSignal = options.signal
      ? AbortSignal.any([this.activeAbortController.signal, options.signal])
      : this.activeAbortController.signal

    const headers = new Headers(options.headers)
    headers.set("Authorization", `Bearer ${record.accessToken}`)

    return this.fetchImpl(targetUrl.toString(), {
      method: options.method ?? "GET",
      headers,
      body: options.body,
      signal: combinedSignal,
    })
  }

  /**
   * Called on Ditto sign-out or account switch so no subsequent Ditto account
   * on this device inherits the prior X connection.
   */
  async clearForSignOut(): Promise<void> {
    await this.disconnect()
  }

  /**
   * Called on Electron `before-quit`: immediately aborts every in-flight X
   * action and cancels any open OAuth callback server.
   */
  shutdown(): void {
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
  readonly openExternal: (url: string) => Promise<void>
  readonly logError: (message: string, error?: unknown) => void
  readonly cipher?: SecretCipher
  readonly clientId?: string
  readonly loopbackPort?: number
}

export function registerXLocalAuth(
  options: RegisterXLocalAuthOptions
): XLocalAuthManager {
  const envPort = Number.parseInt(
    process.env.DITTO_X_OAUTH_LOOPBACK_PORT ?? "",
    10
  )
  const loopbackPort =
    options.loopbackPort ??
    (Number.isInteger(envPort) && envPort > 0 && envPort <= 65535 ? envPort : 0)

  const vault = new XLocalVault(
    join(app.getPath("userData"), X_LOCAL_VAULT_DIR),
    options.cipher ?? safeStorage
  )

  const manager = new XLocalAuthManager({
    vault,
    clientId:
      options.clientId ??
      process.env.DITTO_X_OAUTH_CLIENT_ID ??
      process.env.VITE_X_OAUTH_CLIENT_ID ??
      "",
    loopbackPort,
    openExternal: options.openExternal,
    logError: options.logError,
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
          ? (payload as { clientId?: unknown; scopes?: unknown })
          : {}
      const clientId =
        typeof req.clientId === "string" && req.clientId.trim().length > 0
          ? req.clientId.trim()
          : undefined
      const scopes = Array.isArray(req.scopes)
        ? req.scopes.filter(
            (s): s is string => typeof s === "string" && s.length > 0
          )
        : undefined

      try {
        switch (method) {
          case "status":
            return { ok: true, value: manager.status(clientId) }
          case "connect":
            return {
              ok: true,
              value: await manager.connect({ clientId, scopes }),
            }
          case "cancel":
            return { ok: true, value: manager.cancelPendingConnect() }
          case "disconnect":
            return {
              ok: true,
              value: await manager.disconnect({ clientId }),
            }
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
