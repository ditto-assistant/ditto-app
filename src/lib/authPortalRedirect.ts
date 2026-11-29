import { Capacitor } from "@capacitor/core"
import { getAPIBaseURL } from "@/lib/apiBase"
import { isDesktopApp } from "@/lib/platform"

const PREVIEW_APP_HOST = /^(pr|be|br)-([1-9][0-9]*)-app\.heyditto\.ai$/
const PROD_APP_HOSTS = new Set([
  "app.heyditto.ai",
  "v2.heyditto.ai",
  "assistant.heyditto.ai",
])

const CONFIG_TTL_MS = 60_000
const PORTAL_RETURN_KEY = "ditto.authPortalReturn.v1"
const PORTAL_RETURN_TTL_MS = 15 * 60_000

let cachedPortalRedirect: {
  base: string
  at: number
  answer: Promise<boolean>
} | null = null

/**
 * Maps a first-party Ditto app origin to its paired auth portal origin.
 * Returns null for localhost, raw Firebase/Pages preview URLs, or unknown hosts
 * so the redirect never fires outside a paired first-party domain.
 */
export function resolveAuthPortalOrigin(locationOrigin: string): string | null {
  try {
    const url = new URL(locationOrigin)
    if (url.protocol !== "https:" || url.port) return null
    const host = url.hostname.toLowerCase()
    if (PROD_APP_HOSTS.has(host)) return "https://auth.heyditto.ai"
    if (host === "staging-app.heyditto.ai") {
      return "https://staging-auth.heyditto.ai"
    }
    const preview = PREVIEW_APP_HOST.exec(host)
    if (preview) {
      return `https://${preview[1]}-${preview[2]}-auth.heyditto.ai`
    }
    return null
  } catch {
    return null
  }
}

/**
 * Validates an internal app return path (`pathname + search + hash`).
 * Rejects external origins, protocol-relative paths, backslashes, control
 * characters, and `/login` or `/signup` loops.
 */
export function safeAppReturnPath(
  destination: string | null | undefined
): string {
  if (!destination) return "/"
  const trimmed = destination.trim()
  if (
    !trimmed ||
    trimmed.length > 4096 ||
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    /[\r\n\t\\]/.test(trimmed)
  ) {
    return "/"
  }
  try {
    const url = new URL(trimmed, "https://app.invalid")
    if (url.origin !== "https://app.invalid" || url.pathname.startsWith("//")) {
      return "/"
    }
    if (url.pathname === "/login" || url.pathname === "/signup") {
      return "/"
    }
    return `${url.pathname}${url.search}${url.hash}`
  } catch {
    return "/"
  }
}

export function buildAuthPortalLoginURL(options: {
  authOrigin: string
  pathname: string
  appReturn?: string
  add?: boolean
  method?: "email"
}): string {
  const path = options.pathname.startsWith("/signup") ? "/signup" : "/login"
  const url = new URL(path, options.authOrigin)
  url.searchParams.set("appReturn", safeAppReturnPath(options.appReturn))
  if (options.add) url.searchParams.set("add", "1")
  if (options.method === "email") url.searchParams.set("method", "email")
  return url.href
}

export function shouldRedirectToAuthPortal(options: {
  locationOrigin: string
  search: string
  hasIncomingEmailLink: boolean
  hasPendingGoogleRedirect: boolean
  isAuthenticated: boolean
}): boolean {
  if (import.meta.env.VITE_SIMULATOR === "true") return false
  if (Capacitor.isNativePlatform()) return false
  if (isDesktopApp()) return false
  if (options.isAuthenticated) return false
  if (options.hasIncomingEmailLink || options.hasPendingGoogleRedirect) {
    return false
  }
  if (!resolveAuthPortalOrigin(options.locationOrigin)) return false
  const params = new URLSearchParams(options.search)
  if (params.get("noPortal") === "1") return false
  if (params.get("authReason")) return false
  if (params.get("oobCode") || params.get("mode")) return false
  return true
}

const CONFIG_FETCH_TIMEOUT_MS = 4_000

async function loadAuthPortalConfig(base: string): Promise<boolean> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), CONFIG_FETCH_TIMEOUT_MS)
  try {
    const response = await fetch(`${base}/api/v5/auth/portal-config`, {
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: controller.signal,
    })
    if (!response.ok) return false
    const body = (await response.json().catch(() => null)) as {
      webAuthPortalRedirect?: unknown
    } | null
    return body?.webAuthPortalRedirect === true
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Checks whether the global `web_auth_portal_redirect` flag is enabled.
 * Fails closed (`false`) on network errors, 404s, or unexpected payloads.
 */
export function fetchAuthPortalRedirectEnabled(): Promise<boolean> {
  const base = getAPIBaseURL()
  if (
    !cachedPortalRedirect ||
    cachedPortalRedirect.base !== base ||
    Date.now() - cachedPortalRedirect.at > CONFIG_TTL_MS
  ) {
    cachedPortalRedirect = {
      base,
      at: Date.now(),
      answer: loadAuthPortalConfig(base),
    }
  }
  return cachedPortalRedirect.answer
}

export function resetAuthPortalRedirectCache(): void {
  cachedPortalRedirect = null
}

/**
 * Records that this tab is navigating to `auth.heyditto.ai` for sign-in so
 * `useAuth` adopts the newly established shared session upon return even if
 * the user previously signed out of an app slot.
 */
export function markAuthPortalReturnPending(now = Date.now()): void {
  try {
    sessionStorage.setItem(PORTAL_RETURN_KEY, String(now))
  } catch {
    // Storage may be unavailable in private browsing modes.
  }
}

export function isAuthPortalReturnPending(now = Date.now()): boolean {
  try {
    const raw = sessionStorage.getItem(PORTAL_RETURN_KEY)
    if (!raw) return false
    const at = Number(raw)
    if (
      !Number.isFinite(at) ||
      now - at < 0 ||
      now - at > PORTAL_RETURN_TTL_MS
    ) {
      sessionStorage.removeItem(PORTAL_RETURN_KEY)
      return false
    }
    return true
  } catch {
    return false
  }
}

export function consumeAuthPortalReturnPending(now = Date.now()): boolean {
  const pending = isAuthPortalReturnPending(now)
  try {
    sessionStorage.removeItem(PORTAL_RETURN_KEY)
  } catch {
    // Storage may be unavailable in private browsing modes.
  }
  return pending
}
