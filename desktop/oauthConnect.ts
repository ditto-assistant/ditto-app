import { BrowserWindow, type WebContents } from "electron"
import { stripEmbeddedBrowserTokens } from "./googleMessagesCookies"
import {
  createSecureWebPreferences,
  isConnectionPopupNavigationURL,
} from "./security"

export const DESKTOP_OAUTH_TIMEOUT_MS = 5 * 60 * 1000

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

export type DesktopOAuthAuthorizeResult =
  | { ok: true; callbackUrl: string }
  | { ok: false; code: "cancelled" | "timeout" | "failed" | "invalid" }

export type DesktopOAuthAuthorizeHandle = {
  result: Promise<DesktopOAuthAuthorizeResult>
  cancel(): void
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
  parent?: BrowserWindow | null
  timeoutMs?: number
  registerWebContents?: (contents: WebContents) => void
  createWindow?: () => DesktopOAuthPopupWindowLike
  logError?: (message: string, error?: unknown) => void
}

/**
 * Runs a third-party connector OAuth authorization in a sandboxed, preload-free
 * Electron popup window and intercepts the redirect back to Ditto's registered
 * HTTPS callback URI before any remote callback page loads.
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
    }
  }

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
    settle({ ok: true, callbackUrl: url })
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
        settle({ ok: true, callbackUrl: url })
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
  }
}
