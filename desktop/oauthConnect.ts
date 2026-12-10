import { timingSafeEqual } from "node:crypto"
import { BrowserWindow, type WebContents } from "electron"
import { stripEmbeddedBrowserTokens } from "./googleMessagesCookies"
import {
  createSecureWebPreferences,
  isConnectionPopupNavigationURL,
} from "./security"

export const DESKTOP_OAUTH_TIMEOUT_MS = 5 * 60 * 1000
export const DESKTOP_OAUTH_CALLBACK_SCHEME = "ditto"
export const DESKTOP_OAUTH_CALLBACK_HOST = "oauth"
export const DESKTOP_OAUTH_CALLBACK_PATH = "/callback"
const MAX_CALLBACK_URL_LENGTH = 8192

const ALLOWED_OAUTH_REDIRECT_HOSTS = new Set([
  "assistant.heyditto.ai",
  "app.heyditto.ai",
  "staging-app.heyditto.ai",
  "ditto-app-dev.web.app",
  "ditto-app-dev.firebaseapp.com",
])

const PREVIEW_OAUTH_REDIRECT_HOST = /^(pr|be|br)-[1-9][0-9]*-app\.heyditto\.ai$/
const FIREBASE_PREVIEW_OAUTH_REDIRECT_HOST =
  /^(?:ditto-app-dev|ditto-v2)(?:--pr-?[1-9]\d*-[a-z0-9-]+)?\.web\.app$/
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"])

const ALLOWED_OAUTH_CALLBACK_PATHS = new Set([
  "/google/callback",
  "/slack/callback",
  "/discord/callback",
  "/github/callback",
])

const CONNECTOR_OAUTH_CALLBACK_PATH = /^\/connect\/oauth\/[a-z0-9_-]+$/i
const COMPOSIO_CALLBACK_PATH = "/settings/apps"
const COMPOSIO_CALLBACK_PARAM = "composio_connection"

export type DesktopOAuthAuthorizeMode = "popup" | "system-browser"

export type DesktopOAuthAuthorizeResult =
  | { ok: true; callbackUrl: string; usedFallbackPopup?: boolean }
  | {
      ok: false
      code:
        | "cancelled"
        | "timeout"
        | "failed"
        | "invalid"
        | "open_failed"
        | "state_mismatch"
    }

export type DesktopOAuthCallbackDispatchResult =
  | { handled: true; accepted: true }
  | {
      handled: boolean
      accepted: false
      reason:
        | "ignored"
        | "settled"
        | "redirect_mismatch"
        | "state_mismatch"
        | "not_system_browser"
    }

export type DesktopOAuthAuthorizeHandle = {
  result: Promise<DesktopOAuthAuthorizeResult>
  cancel(): void
  handleCallbackUrl?(rawUrl: unknown): DesktopOAuthCallbackDispatchResult
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

function sameSecret(expected: string, actual: string): boolean {
  const a = Buffer.from(expected)
  const b = Buffer.from(actual)
  return a.length === b.length && timingSafeEqual(a, b)
}

function normalizeCallbackPath(pathname: string): string {
  if (pathname.length > 1 && pathname.endsWith("/")) {
    return pathname.slice(0, -1)
  }
  return pathname
}

function isAllowedDesktopOAuthHost(
  url: URL,
  { allowLoopback = false }: { allowLoopback?: boolean } = {}
): boolean {
  if (url.protocol === "https:" && !url.port) {
    return (
      ALLOWED_OAUTH_REDIRECT_HOSTS.has(url.hostname) ||
      PREVIEW_OAUTH_REDIRECT_HOST.test(url.hostname) ||
      FIREBASE_PREVIEW_OAUTH_REDIRECT_HOST.test(url.hostname)
    )
  }

  if (allowLoopback && url.protocol === "http:") {
    return LOOPBACK_HOSTS.has(url.hostname)
  }

  return false
}

/**
 * Only web HTTPS URLs (and loopback HTTP URLs when explicitly allowed in dev)
 * may be handed to the OS default browser via shell.openExternal. Never pass
 * custom schemes (such as ditto-desktop:// or file://) or credentials.
 */
export function isAllowedSystemBrowserOAuthAuthorizationUrl(
  value: string,
  { allowLoopback = false }: { allowLoopback?: boolean } = {}
): boolean {
  if (hasControlChar(value)) return false
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return false
  }
  if (url.username || url.password || !url.hostname) return false
  if (url.protocol === "https:") return true
  return (
    allowLoopback &&
    url.protocol === "http:" &&
    LOOPBACK_HOSTS.has(url.hostname)
  )
}

/**
 * Strictly parses incoming `ditto://oauth/callback` deep links from the system
 * browser. Rejects control characters, credentials, ports, fragments, and
 * malformed or missing `callback_url` parameters.
 */
export function parseDesktopOAuthCallbackUrl(
  rawUrl: unknown
): { ok: true; callbackUrl: string } | { ok: false } {
  if (typeof rawUrl !== "string" || hasControlChar(rawUrl)) return { ok: false }
  const trimmed = rawUrl.trim()
  if (!trimmed || trimmed.length > MAX_CALLBACK_URL_LENGTH * 3 + 64) {
    return { ok: false }
  }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return { ok: false }
  }

  if (parsed.protocol !== `${DESKTOP_OAUTH_CALLBACK_SCHEME}:`) {
    return { ok: false }
  }
  if (parsed.hostname.toLowerCase() !== DESKTOP_OAUTH_CALLBACK_HOST) {
    return { ok: false }
  }
  if (normalizeCallbackPath(parsed.pathname) !== DESKTOP_OAUTH_CALLBACK_PATH) {
    return { ok: false }
  }
  if (
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.port !== "" ||
    parsed.hash !== ""
  ) {
    return { ok: false }
  }

  const callbackUrl = parsed.searchParams.get("callback_url")
  if (
    !callbackUrl ||
    callbackUrl.length > MAX_CALLBACK_URL_LENGTH ||
    hasControlChar(callbackUrl)
  ) {
    return { ok: false }
  }

  let parsedCallback: URL
  try {
    parsedCallback = new URL(callbackUrl)
  } catch {
    return { ok: false }
  }
  if (parsedCallback.username || parsedCallback.password) {
    return { ok: false }
  }

  return { ok: true, callbackUrl: parsedCallback.href }
}

export function extractDesktopOAuthCallbackUrlFromArgv(
  argv: readonly string[]
): string | null {
  for (const arg of argv) {
    if (parseDesktopOAuthCallbackUrl(arg).ok) {
      return arg.trim()
    }
  }
  return null
}

export function isAllowedDesktopOAuthRedirectUri(
  value: string,
  { allowLoopback = false }: { allowLoopback?: boolean } = {}
): boolean {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return false
  }
  if (url.username || url.password || url.search || url.hash) return false

  const path = normalizeCallbackPath(url.pathname)
  const validPath =
    ALLOWED_OAUTH_CALLBACK_PATHS.has(path) ||
    CONNECTOR_OAUTH_CALLBACK_PATH.test(path) ||
    path === COMPOSIO_CALLBACK_PATH
  if (!validPath) return false

  return isAllowedDesktopOAuthHost(url, { allowLoopback })
}

export function matchesDesktopOAuthRedirect(
  candidateUrl: string,
  redirectUri: string,
  { allowLoopback = false }: { allowLoopback?: boolean } = {}
): boolean {
  let candidate: URL
  let expected: URL
  try {
    candidate = new URL(candidateUrl)
    expected = new URL(redirectUri)
  } catch {
    return false
  }
  if (candidate.username || candidate.password) return false

  const expectedPath = normalizeCallbackPath(expected.pathname)
  const candidatePath = normalizeCallbackPath(candidate.pathname)

  // Composio's callback origin comes from the backend's AppBaseURL() rather
  // than a client-supplied redirect_uri, so match any allowlisted Ditto host
  // carrying the explicit completion query marker.
  if (expectedPath === COMPOSIO_CALLBACK_PATH) {
    return (
      candidatePath === COMPOSIO_CALLBACK_PATH &&
      candidate.searchParams.get(COMPOSIO_CALLBACK_PARAM) === "complete" &&
      isAllowedDesktopOAuthHost(candidate, { allowLoopback })
    )
  }

  return (
    candidate.protocol === expected.protocol &&
    candidate.hostname === expected.hostname &&
    candidate.port === expected.port &&
    candidatePath === expectedPath
  )
}

export interface DesktopOAuthPopupWindowLike {
  isDestroyed(): boolean
  close(): void
  show(): void
  focus(): void
  loadURL(url: string, options?: { userAgent?: string }): Promise<void>
  on(event: "closed", listener: () => void): void
  webContents: Pick<WebContents, "on" | "getUserAgent">
}

export interface StartDesktopOAuthAuthorizeOptions {
  authorizationUrl: string
  redirectUri: string
  desktopAppOrigin: string
  isPackaged: boolean
  allowLoopbackRedirect?: boolean
  mode?: DesktopOAuthAuthorizeMode
  fallbackToPopup?: boolean
  parent?: BrowserWindow | null
  timeoutMs?: number
  registerWebContents?: (contents: WebContents) => void
  createWindow?: () => DesktopOAuthPopupWindowLike
  openExternal?: (url: string) => Promise<void>
  logError?: (message: string, error?: unknown) => void
}

function startDesktopOAuthPopupAuthorize(
  options: StartDesktopOAuthAuthorizeOptions,
  allowLoopback: boolean,
  usedFallbackPopup = false
): DesktopOAuthAuthorizeHandle {
  let settled = false
  let settle: (result: DesktopOAuthAuthorizeResult) => void = () => undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let popup: DesktopOAuthPopupWindowLike | null = null

  const closePopup = () => {
    if (popup && !popup.isDestroyed()) {
      try {
        popup.close()
      } catch {
        // Ignore already-closing window errors.
      }
    }
    popup = null
  }

  const result = new Promise<DesktopOAuthAuthorizeResult>((resolve) => {
    settle = (value) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      closePopup()
      resolve(value)
    }
  })

  try {
    popup = options.createWindow
      ? options.createWindow()
      : new BrowserWindow({
          parent:
            options.parent && !options.parent.isDestroyed()
              ? options.parent
              : undefined,
          width: 600,
          height: 740,
          minWidth: 420,
          minHeight: 540,
          show: true,
          autoHideMenuBar: true,
          title: "Connect account",
          webPreferences: createSecureWebPreferences({
            devTools: !options.isPackaged,
          }),
        })
  } catch (error) {
    options.logError?.("Failed to create desktop OAuth popup window", error)
    settle({ ok: false, code: "failed" })
    return { result, cancel: () => undefined }
  }

  options.registerWebContents?.(popup.webContents as WebContents)

  const maybeCaptureRedirect = (
    event: { preventDefault?: () => void } | null,
    url: string
  ): boolean => {
    if (settled) return true
    if (
      !matchesDesktopOAuthRedirect(url, options.redirectUri, { allowLoopback })
    ) {
      return false
    }
    event?.preventDefault?.()
    settle(
      usedFallbackPopup
        ? { ok: true, callbackUrl: url, usedFallbackPopup: true }
        : { ok: true, callbackUrl: url }
    )
    return true
  }

  popup.webContents.on("will-redirect", (event, url) => {
    maybeCaptureRedirect(event, url)
  })
  popup.webContents.on("will-navigate", (event, url) => {
    maybeCaptureRedirect(event, url)
  })
  popup.webContents.on("did-navigate", (_event, url) => {
    maybeCaptureRedirect(null, url)
  })
  popup.webContents.on(
    "did-fail-load",
    (_event, code, description, url, isMainFrame) => {
      // ERR_ABORTED (-3) is expected when will-redirect/will-navigate intercepts.
      // Ignore subframe load errors so a broken third-party iframe cannot kill
      // an otherwise working OAuth authorization page.
      if (settled || !isMainFrame || code === -3) return
      if (
        matchesDesktopOAuthRedirect(url, options.redirectUri, { allowLoopback })
      ) {
        settle(
          usedFallbackPopup
            ? { ok: true, callbackUrl: url, usedFallbackPopup: true }
            : { ok: true, callbackUrl: url }
        )
        return
      }
      options.logError?.(
        `Desktop OAuth popup failed to load (${code} ${description})`,
        url
      )
      settle({ ok: false, code: "failed" })
    }
  )

  popup.on("closed", () => {
    settle({ ok: false, code: "cancelled" })
  })

  timer = setTimeout(
    () => settle({ ok: false, code: "timeout" }),
    options.timeoutMs ?? DESKTOP_OAUTH_TIMEOUT_MS
  )
  timer.unref?.()

  const userAgent = stripEmbeddedBrowserTokens(popup.webContents.getUserAgent())
  void popup
    .loadURL(options.authorizationUrl, userAgent ? { userAgent } : undefined)
    .catch((error) => {
      if (settled) return
      options.logError?.(
        "Failed to load desktop OAuth authorization URL",
        error
      )
      settle({ ok: false, code: "failed" })
    })

  return {
    result,
    cancel: () => settle({ ok: false, code: "cancelled" }),
    handleCallbackUrl: () => ({
      handled: false,
      accepted: false,
      reason: "not_system_browser",
    }),
  }
}

function extractExpectedOAuthState(authorizationUrl: string): string | null {
  try {
    const value = new URL(authorizationUrl).searchParams.get("state")
    return value && value.length > 0 ? value : null
  } catch {
    return null
  }
}

function startDesktopOAuthSystemBrowserAuthorize(
  options: StartDesktopOAuthAuthorizeOptions,
  allowLoopback: boolean
): DesktopOAuthAuthorizeHandle {
  if (
    !isAllowedSystemBrowserOAuthAuthorizationUrl(options.authorizationUrl, {
      allowLoopback,
    })
  ) {
    return {
      result: Promise.resolve({ ok: false, code: "invalid" }),
      cancel: () => undefined,
      handleCallbackUrl: () => ({
        handled: false,
        accepted: false,
        reason: "settled",
      }),
    }
  }

  const expectedState = extractExpectedOAuthState(options.authorizationUrl)
  if (!expectedState) {
    options.logError?.(
      "Rejected system-browser desktop OAuth request without an OAuth state parameter"
    )
    return {
      result: Promise.resolve({ ok: false, code: "invalid" }),
      cancel: () => undefined,
      handleCallbackUrl: () => ({
        handled: false,
        accepted: false,
        reason: "settled",
      }),
    }
  }
  let settled = false
  let settle: (result: DesktopOAuthAuthorizeResult) => void = () => undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let fallbackHandle: DesktopOAuthAuthorizeHandle | null = null

  const result = new Promise<DesktopOAuthAuthorizeResult>((resolve) => {
    settle = (value) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      const activeFallback = fallbackHandle
      fallbackHandle = null
      if (activeFallback) {
        activeFallback.cancel()
      }
      resolve(value)
    }
  })

  const fallbackToPopup = (reason: string, error?: unknown) => {
    if (settled) return
    options.logError?.(reason, error)
    if (!options.fallbackToPopup) {
      settle({ ok: false, code: "open_failed" })
      return
    }
    if (timer) {
      clearTimeout(timer)
      timer = undefined
    }
    const popupHandle = startDesktopOAuthPopupAuthorize(
      options,
      allowLoopback,
      true
    )
    fallbackHandle = popupHandle
    void popupHandle.result.then((popupResult) => {
      settle(popupResult)
    })
  }

  if (!options.openExternal) {
    fallbackToPopup("System browser opener is unavailable for desktop OAuth")
  } else {
    timer = setTimeout(
      () => settle({ ok: false, code: "timeout" }),
      options.timeoutMs ?? DESKTOP_OAUTH_TIMEOUT_MS
    )
    timer.unref?.()

    void options.openExternal(options.authorizationUrl).catch((error) => {
      fallbackToPopup(
        "Failed to open default system browser for desktop OAuth",
        error
      )
    })
  }

  return {
    result,
    cancel: () => {
      fallbackHandle?.cancel()
      settle({ ok: false, code: "cancelled" })
    },
    handleCallbackUrl(rawUrl: unknown): DesktopOAuthCallbackDispatchResult {
      const parsed = parseDesktopOAuthCallbackUrl(rawUrl)
      if (!parsed.ok) {
        return { handled: false, accepted: false, reason: "ignored" }
      }
      if (settled) {
        return { handled: true, accepted: false, reason: "settled" }
      }
      if (
        !matchesDesktopOAuthRedirect(parsed.callbackUrl, options.redirectUri, {
          allowLoopback,
        })
      ) {
        options.logError?.(
          "Rejected desktop OAuth callback with mismatched redirect URI"
        )
        return { handled: true, accepted: false, reason: "redirect_mismatch" }
      }
      if (expectedState !== null) {
        let returnedState = ""
        try {
          returnedState =
            new URL(parsed.callbackUrl).searchParams.get("state") ?? ""
        } catch {
          returnedState = ""
        }
        if (!returnedState || !sameSecret(expectedState, returnedState)) {
          options.logError?.(
            "Rejected desktop OAuth callback with mismatched OAuth state"
          )
          settle({ ok: false, code: "state_mismatch" })
          return { handled: true, accepted: false, reason: "state_mismatch" }
        }
      }
      settle({ ok: true, callbackUrl: parsed.callbackUrl })
      return { handled: true, accepted: true }
    },
  }
}

/**
 * Runs a third-party connector OAuth authorization either in the user's
 * default system browser (returning via the registered `ditto://oauth/callback`
 * URL scheme with exact redirect and constant-time state checks, plus popup
 * fallback when enabled) or in a sandboxed, preload-free Electron popup window
 * that intercepts the redirect back to Ditto's registered HTTPS callback URI.
 */
export function startDesktopOAuthAuthorize(
  options: StartDesktopOAuthAuthorizeOptions
): DesktopOAuthAuthorizeHandle {
  const allowLoopback = options.allowLoopbackRedirect ?? !options.isPackaged
  if (
    !isConnectionPopupNavigationURL(
      options.authorizationUrl,
      options.desktopAppOrigin
    ) ||
    !isAllowedDesktopOAuthRedirectUri(options.redirectUri, {
      allowLoopback,
    })
  ) {
    return {
      result: Promise.resolve({ ok: false, code: "invalid" }),
      cancel: () => undefined,
      handleCallbackUrl: () => ({
        handled: false,
        accepted: false,
        reason: "settled",
      }),
    }
  }

  if (options.mode === "system-browser") {
    return startDesktopOAuthSystemBrowserAuthorize(options, allowLoopback)
  }

  return startDesktopOAuthPopupAuthorize(options, allowLoopback)
}
