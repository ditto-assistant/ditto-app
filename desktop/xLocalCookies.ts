/**
 * Pure, Electron-free helpers for Ditto Desktop's local X web-session sign-in.
 *
 * Mirrors `googleMessagesCookies.ts`: when the user signs in to `x.com` inside
 * an isolated local browser/window, X sets `auth_token` (HttpOnly session
 * token) and `ct0` (CSRF token). Only those minimal X session cookies are
 * selected and sealed in the local OS keychain; everything else is dropped and
 * no session material ever leaves the user's device.
 */
import type { BrowserCookie } from "./googleMessagesCookies"

export const X_REQUIRED_COOKIES = ["auth_token", "ct0"] as const

const X_OPTIONAL_COOKIES: ReadonlySet<string> = new Set([
  "twid",
  "kdt",
  "att",
  "guest_id",
])

export interface XSessionCookieSelection {
  /** True once both `auth_token` and `ct0` are present on an X domain. */
  readonly ready: boolean
  /** Only the filtered X session cookies, keyed by cookie name. */
  readonly cookies: Readonly<Record<string, string>>
  /** Required cookies not observed yet. */
  readonly missing: readonly string[]
}

function normalizeDomain(domain: string): string {
  return domain.trim().replace(/^\./, "").toLowerCase()
}

function isXPrimaryDomain(domain: string): boolean {
  const host = normalizeDomain(domain)
  return host === "x.com" || host.endsWith(".x.com")
}

function isXAllowedCookieDomain(domain: string): boolean {
  const host = normalizeDomain(domain)
  return (
    isXPrimaryDomain(host) ||
    host === "twitter.com" ||
    host.endsWith(".twitter.com")
  )
}

function isWantedXCookie(name: string): boolean {
  return (
    (X_REQUIRED_COOKIES as readonly string[]).includes(name) ||
    X_OPTIONAL_COOKIES.has(name)
  )
}

// Control characters and ";" cannot safely travel inside a Cookie header.
function isSafeCookieValue(value: string): boolean {
  if (value.length === 0 || value.length > 16 * 1024) return false
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code < 0x20 || code === 0x7f || code === 0x3b) return false
  }
  return true
}

/**
 * Selects only X session cookies (`auth_token`, `ct0`, plus minimal optional
 * session identifiers) from a browser cookie jar. Prefers `.x.com` over legacy
 * `.twitter.com` when both exist.
 */
export function selectXSessionCookies(
  cookies: Iterable<BrowserCookie>
): XSessionCookieSelection {
  const selected: Record<string, string> = {}
  const fromPrimaryX = new Set<string>()

  for (const cookie of cookies) {
    if (!isWantedXCookie(cookie.name) || !isSafeCookieValue(cookie.value)) {
      continue
    }
    const domain = cookie.domain ?? ""
    if (!isXAllowedCookieDomain(domain)) continue

    const isPrimary = isXPrimaryDomain(domain)
    if (cookie.name in selected) {
      if (!isPrimary || fromPrimaryX.has(cookie.name)) continue
    }
    selected[cookie.name] = cookie.value
    if (isPrimary) fromPrimaryX.add(cookie.name)
  }

  const missing = X_REQUIRED_COOKIES.filter((name) => !(name in selected))
  return { ready: missing.length === 0, cookies: selected, missing }
}

/**
 * Extracts the numeric X user ID from X's `twid` cookie (`u%3D12345` or
 * `u=12345`), if present.
 */
export function extractUserIdFromTwid(twid?: string): string | null {
  if (!twid) return null
  let decoded = twid
  try {
    decoded = decodeURIComponent(twid)
  } catch {
    // Keep raw value if malformed percent-encoding.
  }
  const match = /^u=(\d{1,32})$/.exec(decoded.trim())
  return match?.[1] ?? null
}

/**
 * Formats filtered X cookies into a safe `Cookie` request header.
 */
export function buildXCookieHeader(
  cookies: Readonly<Record<string, string>>
): string {
  const parts: string[] = []
  for (const [name, value] of Object.entries(cookies)) {
    if (!isWantedXCookie(name) || !isSafeCookieValue(value)) continue
    parts.push(`${name}=${value}`)
  }
  return parts.join("; ")
}
