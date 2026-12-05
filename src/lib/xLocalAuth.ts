/**
 * Shared client & PKCE helpers for device-only X OAuth 2.0 authentication.
 *
 * Security invariants:
 * - Tokens NEVER leave the user's device and NEVER touch Ditto cloud.
 * - On Desktop (Electron): all OAuth token exchange, keychain sealing, refresh,
 *   and revocation run strictly inside the Electron main process.
 * - On Mobile (iOS / Android Capacitor): all OAuth token exchange, Keychain /
 *   Android KeyStore sealing, refresh, and revocation run strictly inside the
 *   native `DittoXLocalAuth` plugin.
 * - On hosted web browsers: intentionally unsupported — never stores X bearer
 *   tokens in `localStorage`, `sessionStorage`, or `IndexedDB`, and never
 *   proxies them through Ditto cloud.
 */
import { Capacitor, registerPlugin } from "@capacitor/core"

export const X_OAUTH_AUTHORIZE_URL = "https://x.com/i/oauth2/authorize"
export const X_OAUTH_TOKEN_URL = "https://api.x.com/2/oauth2/token"
export const X_OAUTH_REVOKE_URL = "https://api.x.com/2/oauth2/revoke"
export const X_NATIVE_CALLBACK_SCHEME = "ai.omniaura.ditto"
export const X_NATIVE_CALLBACK_URL = "ai.omniaura.ditto://x/callback"

export const X_LOCAL_DEFAULT_SCOPES = [
  "tweet.read",
  "tweet.write",
  "users.read",
  "media.write",
  "dm.read",
  "dm.write",
  "offline.access",
] as const

const ALLOWED_X_API_HOSTS = new Set(["api.x.com", "upload.x.com"])

export type XLocalStorageBackend =
  | "macos_keychain"
  | "windows_dpapi"
  | "linux_secret_service"
  | "ios_keychain"
  | "android_keystore"
  | "unavailable"
  | "unsupported_web"

export interface XLocalAccount {
  readonly id: string
  readonly username: string
  readonly name: string
  readonly profileImageUrl?: string
}

export interface XLocalStatus {
  readonly supported: boolean
  readonly platform: "desktop" | "ios" | "android" | "web"
  readonly connected: boolean
  readonly vaultAvailable: boolean
  readonly storageBackend: XLocalStorageBackend
  readonly pendingAuth: boolean
  readonly clientConfigured: boolean
  readonly account: XLocalAccount | null
  readonly scopes: readonly string[]
  readonly connectedAt: string | null
  readonly expiresAtMs: number | null
  readonly canRefresh: boolean
}

export interface XLocalDisconnectOutcome {
  readonly disconnected: true
  readonly revokedRemotely: boolean
  readonly revokeErrorCode?: string
}

export interface XLocalCapability {
  readonly id: string
  readonly label: string
  readonly detail: string
  readonly approvalGated: boolean
  readonly requiredScopes: readonly string[]
}

export type XLocalClientResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: string }

interface NativeXLocalAuthPlugin {
  status(options?: { clientId?: string }): Promise<{
    connected: boolean
    vaultAvailable: boolean
    storageBackend: "ios_keychain" | "android_keystore" | "unavailable"
    pendingAuth: boolean
    clientConfigured: boolean
    account: XLocalAccount | null
    scopes: string[]
    connectedAt: string | null
    expiresAtMs: number | null
    canRefresh: boolean
  }>
  connect(options: {
    clientId: string
    scopes: string[]
    redirectUri: string
  }): Promise<{
    connected: boolean
    vaultAvailable: boolean
    storageBackend: "ios_keychain" | "android_keystore" | "unavailable"
    pendingAuth: boolean
    clientConfigured: boolean
    account: XLocalAccount | null
    scopes: string[]
    connectedAt: string | null
    expiresAtMs: number | null
    canRefresh: boolean
  }>
  cancel(): Promise<{ cancelled: boolean }>
  disconnect(options?: { clientId?: string }): Promise<XLocalDisconnectOutcome>
}

const NativeXLocalAuth =
  registerPlugin<NativeXLocalAuthPlugin>("DittoXLocalAuth")

/**
 * Guard against any code accidentally routing X OAuth tokens or calls through
 * Ditto cloud or a third-party server.
 */
export function assertXApiEndpoint(rawUrl: string): URL {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw new Error("Invalid X API URL.")
  }
  const host = parsed.hostname.toLowerCase()
  if (parsed.protocol !== "https:" || !ALLOWED_X_API_HOSTS.has(host)) {
    throw new Error(`Refused to send X credentials to disallowed host: ${host}`)
  }
  return parsed
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = ""
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!)
  }
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "")
}

/**
 * Generates an RFC 7636 PKCE verifier (86 base64url chars) and its S256
 * challenge using WebCrypto.
 */
export async function generatePkcePair(): Promise<{
  codeVerifier: string
  codeChallenge: string
  codeChallengeMethod: "S256"
}> {
  const random = new Uint8Array(64)
  crypto.getRandomValues(random)
  const codeVerifier = bytesToBase64Url(random)
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(codeVerifier)
  )
  const codeChallenge = bytesToBase64Url(new Uint8Array(digest))
  return { codeVerifier, codeChallenge, codeChallengeMethod: "S256" }
}

/**
 * Builds the X OAuth 2.0 PKCE authorization URL.
 */
export function buildXAuthorizeUrl(params: {
  readonly clientId: string
  readonly redirectUri: string
  readonly state: string
  readonly codeChallenge: string
  readonly scopes?: readonly string[]
}): string {
  const clientId = params.clientId.trim()
  if (!clientId) throw new Error("X OAuth client ID is required.")
  const url = new URL(X_OAUTH_AUTHORIZE_URL)
  url.searchParams.set("response_type", "code")
  url.searchParams.set("client_id", clientId)
  url.searchParams.set("redirect_uri", params.redirectUri)
  url.searchParams.set(
    "scope",
    (params.scopes && params.scopes.length > 0
      ? params.scopes
      : X_LOCAL_DEFAULT_SCOPES
    ).join(" ")
  )
  url.searchParams.set("state", params.state)
  url.searchParams.set("code_challenge", params.codeChallenge)
  url.searchParams.set("code_challenge_method", "S256")
  return url.toString()
}

export type ParsedXCallback =
  | { ok: true; code: string; state: string }
  | { ok: false; error: string; state: string | null }

/**
 * Parses a local X OAuth callback URL (`ai.omniaura.ditto://x/callback?...` or
 * `http://127.0.0.1:<port>/callback?...`). Returns null for unrelated URLs.
 */
export function parseXCallbackUrl(rawUrl: string): ParsedXCallback | null {
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    return null
  }
  const isNative =
    url.protocol === `${X_NATIVE_CALLBACK_SCHEME}:` &&
    url.hostname.toLowerCase() === "x" &&
    url.pathname === "/callback"
  const isLoopback =
    url.protocol === "http:" &&
    url.hostname === "127.0.0.1" &&
    url.pathname === "/callback"
  if (!isNative && !isLoopback) return null

  const state = url.searchParams.get("state")
  const oauthError = url.searchParams.get("error")
  if (oauthError) {
    return { ok: false, error: oauthError, state }
  }
  const code = (url.searchParams.get("code") ?? "").trim()
  if (!code || !state) {
    return { ok: false, error: "missing_code_or_state", state }
  }
  return { ok: true, code, state }
}

/**
 * Maps granted X OAuth 2.0 scopes (or the default requested set before sign-in)
 * into transparent, human-readable capabilities shown in Settings.
 */
export function describeXCapabilities(
  scopes: readonly string[] = X_LOCAL_DEFAULT_SCOPES
): XLocalCapability[] {
  const granted = new Set(scopes)
  const items: XLocalCapability[] = []

  if (granted.has("users.read") || granted.has("tweet.read")) {
    items.push({
      id: "read_account",
      label: "Read your X profile and posts",
      detail:
        "Identifies your connected @handle and lets Ditto reference your posts directly from this device.",
      approvalGated: false,
      requiredScopes: ["users.read", "tweet.read"],
    })
  }
  if (granted.has("tweet.write")) {
    items.push({
      id: "publish_posts",
      label: "Draft and publish posts, replies, quotes, and reposts",
      detail:
        "Always opens an approval card with the exact text and target before posting. Ditto never auto-posts.",
      approvalGated: true,
      requiredScopes: ["tweet.write"],
    })
  }
  if (granted.has("media.write")) {
    items.push({
      id: "upload_media",
      label: "Upload images, GIFs, and video with captions",
      detail:
        "Uploads media directly from your device to X when you approve a post.",
      approvalGated: true,
      requiredScopes: ["media.write"],
    })
  }
  if (granted.has("dm.read") || granted.has("dm.write")) {
    items.push({
      id: "direct_messages",
      label: "Send direct messages on X",
      detail:
        "Every DM requires an approval card. Direct message contents are never copied into Ditto cloud memory.",
      approvalGated: true,
      requiredScopes: ["dm.read", "dm.write"],
    })
  }
  if (granted.has("offline.access")) {
    items.push({
      id: "local_refresh",
      label: "Stay connected on this device",
      detail:
        "Refreshes your X token directly from this device's Keychain without sending credentials to Ditto servers.",
      approvalGated: false,
      requiredScopes: ["offline.access"],
    })
  }
  return items
}

export function describeStorageBackend(backend: XLocalStorageBackend): string {
  switch (backend) {
    case "macos_keychain":
      return "macOS Keychain (device-only)"
    case "windows_dpapi":
      return "Windows Credential Manager / DPAPI (device-only)"
    case "linux_secret_service":
      return "Linux Secret Service (device-only)"
    case "ios_keychain":
      return "iOS Keychain (ThisDeviceOnly, excluded from backups)"
    case "android_keystore":
      return "Android KeyStore AES-256-GCM (device-only)"
    case "unsupported_web":
      return "Requires Ditto Desktop or Mobile app"
    case "unavailable":
    default:
      return "OS keychain encryption unavailable"
  }
}

export function resolveConfiguredXClientId(): string {
  const fromVite =
    typeof import.meta !== "undefined" &&
    import.meta.env &&
    typeof import.meta.env.VITE_X_OAUTH_CLIENT_ID === "string"
      ? import.meta.env.VITE_X_OAUTH_CLIENT_ID.trim()
      : ""
  return fromVite
}

function unsupportedWebStatus(clientId?: string): XLocalStatus {
  return {
    supported: false,
    platform: "web",
    connected: false,
    vaultAvailable: false,
    storageBackend: "unsupported_web",
    pendingAuth: false,
    clientConfigured: Boolean(
      (clientId ?? resolveConfiguredXClientId()).trim()
    ),
    account: null,
    scopes: [],
    connectedAt: null,
    expiresAtMs: null,
    canRefresh: false,
  }
}

function detectPlatform(): "desktop" | "ios" | "android" | "web" {
  if (typeof window !== "undefined" && window.dittoDesktop?.xLocalAuth) {
    return "desktop"
  }
  if (Capacitor.isNativePlatform()) {
    const p = Capacitor.getPlatform()
    if (p === "ios") return "ios"
    if (p === "android") return "android"
  }
  return "web"
}

function mapNativeError(err: unknown): string {
  if (err && typeof err === "object") {
    const code = (err as { code?: unknown }).code
    if (typeof code === "string" && code.length > 0) return code
    const msg = (err as { message?: unknown }).message
    if (typeof msg === "string") {
      if (/cancel/i.test(msg)) return "cancelled"
      if (/access_denied/i.test(msg)) return "access_denied"
      if (/keychain|keystore|unavailable/i.test(msg)) return "unavailable"
      if (/client.?id/i.test(msg)) return "missing_client_id"
    }
  }
  return "failed"
}

/**
 * Unified device-only X local auth client. Never touches Ditto cloud APIs.
 */
export const xLocalAuthClient = {
  platform(): "desktop" | "ios" | "android" | "web" {
    return detectPlatform()
  },

  async status(options?: {
    clientId?: string
  }): Promise<XLocalClientResult<XLocalStatus>> {
    const clientId = (options?.clientId ?? resolveConfiguredXClientId()).trim()
    const platform = detectPlatform()

    if (platform === "desktop" && window.dittoDesktop?.xLocalAuth) {
      const res = await window.dittoDesktop.xLocalAuth.status(
        clientId ? { clientId } : undefined
      )
      if (!res.ok) return res
      return {
        ok: true,
        value: {
          supported: true,
          platform: "desktop",
          ...res.value,
        },
      }
    }

    if (platform === "ios" || platform === "android") {
      try {
        const res = await NativeXLocalAuth.status(
          clientId ? { clientId } : undefined
        )
        return {
          ok: true,
          value: {
            supported: true,
            platform,
            ...res,
          },
        }
      } catch (err) {
        return { ok: false, code: mapNativeError(err) }
      }
    }

    return { ok: true, value: unsupportedWebStatus(clientId) }
  },

  async connect(options?: {
    clientId?: string
    scopes?: readonly string[]
  }): Promise<XLocalClientResult<XLocalStatus>> {
    const clientId = (options?.clientId ?? resolveConfiguredXClientId()).trim()
    const scopes =
      options?.scopes && options.scopes.length > 0
        ? [...options.scopes]
        : [...X_LOCAL_DEFAULT_SCOPES]
    const platform = detectPlatform()

    if (platform === "desktop" && window.dittoDesktop?.xLocalAuth) {
      const res = await window.dittoDesktop.xLocalAuth.connect({
        ...(clientId ? { clientId } : {}),
        scopes,
      })
      if (!res.ok) return res
      return {
        ok: true,
        value: {
          supported: true,
          platform: "desktop",
          ...res.value,
        },
      }
    }

    if (platform === "ios" || platform === "android") {
      if (!clientId) return { ok: false, code: "missing_client_id" }
      try {
        const res = await NativeXLocalAuth.connect({
          clientId,
          scopes,
          redirectUri: X_NATIVE_CALLBACK_URL,
        })
        return {
          ok: true,
          value: {
            supported: true,
            platform,
            ...res,
          },
        }
      } catch (err) {
        return { ok: false, code: mapNativeError(err) }
      }
    }

    return { ok: false, code: "unsupported_web" }
  },

  async cancel(): Promise<XLocalClientResult<boolean>> {
    const platform = detectPlatform()
    if (platform === "desktop" && window.dittoDesktop?.xLocalAuth) {
      return window.dittoDesktop.xLocalAuth.cancel()
    }
    if (platform === "ios" || platform === "android") {
      try {
        const res = await NativeXLocalAuth.cancel()
        return { ok: true, value: res.cancelled === true }
      } catch (err) {
        return { ok: false, code: mapNativeError(err) }
      }
    }
    return { ok: true, value: false }
  },

  async disconnect(options?: {
    clientId?: string
  }): Promise<XLocalClientResult<XLocalDisconnectOutcome>> {
    const clientId = (options?.clientId ?? resolveConfiguredXClientId()).trim()
    const platform = detectPlatform()

    if (platform === "desktop" && window.dittoDesktop?.xLocalAuth) {
      return window.dittoDesktop.xLocalAuth.disconnect(
        clientId ? { clientId } : undefined
      )
    }

    if (platform === "ios" || platform === "android") {
      try {
        const res = await NativeXLocalAuth.disconnect(
          clientId ? { clientId } : undefined
        )
        return { ok: true, value: res }
      } catch (err) {
        return { ok: false, code: mapNativeError(err) }
      }
    }

    return { ok: false, code: "unsupported_web" }
  },
}
