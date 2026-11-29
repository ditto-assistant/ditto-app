/**
 * Pure, Electron-free helpers for Ditto Desktop's Google Messages sign-in
 * window.
 *
 * Google Messages' current "Device pairing" flow pairs by signing in with the
 * same Google Account and confirming an emoji on the Android phone. The
 * hosted bridge needs the first-party Messages-for-web session cookies from a
 * signed-in browser. `OSID` is set on `messages.google.com` only once
 * Messages for web itself has loaded, so it doubles as the completion signal
 * the sign-in window watches for. Everything that is not Google auth material
 * is dropped before leaving the desktop shell.
 */

export const GOOGLE_MESSAGES_REQUIRED_COOKIES = [
  "SID",
  "HSID",
  "SSID",
  "APISID",
  "SAPISID",
  "OSID",
] as const

const OPTIONAL_COOKIES: ReadonlySet<string> = new Set([
  "LSID",
  "SIDCC",
  "NID",
  "CONSENT",
  "SOCS",
  "__Secure-1PSID",
  "__Secure-3PSID",
  "__Secure-1PAPISID",
  "__Secure-3PAPISID",
  "__Secure-1PSIDTS",
  "__Secure-3PSIDTS",
  "__Secure-1PSIDCC",
  "__Secure-3PSIDCC",
  "__Secure-OSID",
  "__Host-GAPS",
  "__Host-1PLSID",
  "__Host-3PLSID",
])

/** Subset of Electron's `Cookie` that this module reads. */
export interface BrowserCookie {
  readonly name: string
  readonly domain?: string | undefined
  readonly value: string
}

export interface GoogleMessagesCookieSelection {
  /** True once every required Google auth cookie (including messages.google.com OSID) is present. */
  readonly ready: boolean
  /** Only the filtered Google auth cookies, keyed by name. */
  readonly cookies: Readonly<Record<string, string>>
  /** Required cookies not seen yet. */
  readonly missing: readonly string[]
}

function normalizeDomain(domain: string): string {
  return domain.trim().replace(/^\./, "").toLowerCase()
}

function isGoogleDomain(domain: string): boolean {
  const host = normalizeDomain(domain)
  return host === "google.com" || host.endsWith(".google.com")
}

function isMessagesGoogleDomain(domain: string): boolean {
  const host = normalizeDomain(domain)
  return host === "messages.google.com" || host.endsWith(".messages.google.com")
}

function isWantedCookie(name: string): boolean {
  return (
    (GOOGLE_MESSAGES_REQUIRED_COOKIES as readonly string[]).includes(name) ||
    OPTIONAL_COOKIES.has(name)
  )
}

// Control characters and ";" cannot travel safely in a Cookie header.
function isSafeCookieValue(value: string): boolean {
  if (value.length === 0 || value.length > 16 * 1024) return false
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code < 0x20 || code === 0x7f || code === 0x3b) return false
  }
  return true
}

/**
 * Picks only Google auth cookies out of a session's cookie list.
 *
 * `OSID` must come from `messages.google.com` so an `OSID` set on another
 * Google subdomain during sign-in cannot prematurely complete pairing before
 * Messages for web has loaded. For all other Google auth cookies, a
 * `messages.google.com` cookie takes precedence over a broader `.google.com`
 * cookie if both exist.
 */
export function selectGoogleMessagesCookies(
  cookies: Iterable<BrowserCookie>
): GoogleMessagesCookieSelection {
  const selected: Record<string, string> = {}
  const fromMessagesHost = new Set<string>()

  for (const cookie of cookies) {
    if (!isWantedCookie(cookie.name) || !isSafeCookieValue(cookie.value)) {
      continue
    }
    const domain = cookie.domain ?? ""
    if (!isGoogleDomain(domain)) continue

    const isMessages = isMessagesGoogleDomain(domain)
    if (cookie.name === "OSID" && !isMessages) continue

    if (cookie.name in selected) {
      if (!isMessages || fromMessagesHost.has(cookie.name)) continue
    }
    selected[cookie.name] = cookie.value
    if (isMessages) fromMessagesHost.add(cookie.name)
  }

  const missing = GOOGLE_MESSAGES_REQUIRED_COOKIES.filter(
    (name) => !(name in selected)
  )
  return { ready: missing.length === 0, cookies: selected, missing }
}

/**
 * Removes Electron and app-name tokens from Chromium's User-Agent string so
 * Google's sign-in page treats the isolated sign-in window as stock Chrome
 * instead of refusing embedded browsers.
 */
export function stripEmbeddedBrowserTokens(userAgent: string): string {
  return userAgent
    .replace(/\s+Electron\/[^\s]+/gi, "")
    .replace(/\s+(?:Ditto|ditto-app)\/[^\s]+/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim()
}
