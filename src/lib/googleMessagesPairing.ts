/**
 * Google Messages device pairing helpers.
 *
 * Google Messages' "Device pairing" screen offers two ways to link a
 * companion device. From the web app the QR link is the flow a browser can
 * complete on its own, so it comes first. Google Account pairing (sign in to
 * the same Google Account, then confirm a pairing emoji on the phone) needs
 * the Messages-for-web session cookies, which only a native surface can
 * capture: Ditto Desktop does that in an isolated sign-in window. The web app
 * keeps a demoted fallback that accepts pasted cookies (devtools "Copy as
 * cURL", a cookie-manager export, or a raw Cookie header); this module
 * normalizes any of those formats client-side so the form can say exactly
 * what is missing before the request leaves the device, and the backend
 * re-validates. Cookies copied from a normal browser profile can be
 * device-bound and stop working, which is why the paste box is a last resort.
 */

/**
 * Where to get Ditto Desktop, which captures the Google sign-in for Google
 * Account pairing without any cookie copying.
 */
export const DITTO_DESKTOP_DOWNLOAD_URL =
  "https://github.com/ditto-assistant/ditto-desktop/releases/latest"

/** Where to sign in so the browser holds the cookies Google Account pairing needs. */
export const GOOGLE_MESSAGES_SIGN_IN_URL =
  "https://accounts.google.com/AccountChooser?continue=https://messages.google.com/web/config"

/** Google session cookies libgm needs to begin account pairing (mirrors the backend). */
export const REQUIRED_GOOGLE_MESSAGES_COOKIES = [
  "SID",
  "HSID",
  "SSID",
  "APISID",
  "SAPISID",
  "OSID",
] as const

const OPTIONAL_GOOGLE_MESSAGES_COOKIES = new Set([
  "LSID",
  "SIDCC",
  "NID",
  "CONSENT",
  "SOCS",
])

/** How often a device-pairing wait (QR / emoji) asks the backend whether the phone confirmed. */
export const PAIRING_POLL_INTERVAL_MS = 2500

export type ParsedGoogleMessagesCookies =
  | { ok: Record<string, string>; err?: undefined }
  | { ok?: undefined; err: string }

/**
 * Parses whatever the user pasted into the Google auth cookies the backend
 * forwards to the bridge. Returns a friendly error naming the missing cookie
 * when the paste came from a browser that never opened Messages for web.
 */
export function parseGoogleMessagesCookies(
  input: string
): ParsedGoogleMessagesCookies {
  const text = input.trim()
  if (!text) {
    return {
      err: "Paste the cookies from a browser signed in to messages.google.com.",
    }
  }

  let raw: Record<string, string> | null
  if (text.startsWith("{")) {
    raw = parseCookieObject(text)
    if (!raw)
      return { err: "That isn't a JSON object of cookie names and values." }
  } else if (text.startsWith("[")) {
    raw = parseCookieExport(text)
    if (!raw) {
      return {
        err: "That isn't a cookie export (a JSON list of name/value entries).",
      }
    }
  } else if (text.includes("curl ")) {
    raw = parseCookieCurl(text)
    if (!raw) {
      return {
        err: "That cURL command has no cookie header. Copy it from a messages.google.com request.",
      }
    }
  } else {
    raw = parseCookieHeader(text)
    if (!raw) {
      return {
        err: "Paste the cookies as JSON, a devtools cURL command, or a Cookie header.",
      }
    }
  }

  const cookies: Record<string, string> = {}
  for (const [name, value] of Object.entries(raw)) {
    if (!isWantedCookie(name)) continue
    if (!isValidCookie(name, value)) {
      return {
        err: "One of the cookies contains characters that aren't allowed.",
      }
    }
    cookies[name] = value
  }

  const missing = REQUIRED_GOOGLE_MESSAGES_COOKIES.filter(
    (name) => !cookies[name]
  )
  if (missing.length === 1 && missing[0] === "OSID") {
    return {
      err: "The OSID cookie is missing. Sign in at messages.google.com/web first, then copy the cookies from that page.",
    }
  }
  if (missing.length === REQUIRED_GOOGLE_MESSAGES_COOKIES.length) {
    return {
      err: "No Google sign-in cookies found. Make sure that browser is signed in to Google, then copy again.",
    }
  }
  if (missing.length > 0) {
    return {
      err: `Missing Google cookies: ${missing.join(", ")}. Copy them again.`,
    }
  }
  return { ok: cookies }
}

function parseCookieObject(text: string): Record<string, string> | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  if (!isRecord(parsed)) return null
  let object = parsed
  // mautrix-style wrapper {"cookies": {...}} is common in copied examples.
  const nested = object.cookies
  if (Object.keys(object).length === 1 && isRecord(nested)) object = nested
  const cookies: Record<string, string> = {}
  for (const [name, value] of Object.entries(object)) {
    if (typeof value === "string") {
      if (value) cookies[name] = value
    } else if (
      isRecord(value) &&
      typeof value.value === "string" &&
      value.value
    ) {
      // Cookie-manager exports keyed by name: {"SID": {"value": "..."}}.
      cookies[name] = value.value
    }
  }
  return cookies
}

function parseCookieExport(text: string): Record<string, string> | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  if (!Array.isArray(parsed)) return null
  const cookies: Record<string, string> = {}
  const fromGoogle = new Set<string>()
  for (const entry of parsed) {
    if (!isRecord(entry)) continue
    const name = typeof entry.name === "string" ? entry.name : ""
    const value = typeof entry.value === "string" ? entry.value : ""
    if (!name || !value) continue
    const google = isGoogleDomain(
      typeof entry.domain === "string" ? entry.domain : ""
    )
    // A whole-browser export can carry same-named cookies for other sites;
    // let a google.com cookie win over an earlier unrelated one.
    if (name in cookies && (fromGoogle.has(name) || !google)) continue
    cookies[name] = value
    if (google) fromGoogle.add(name)
  }
  return cookies
}

function parseCookieCurl(text: string): Record<string, string> | null {
  const lower = text.toLowerCase()
  const headerAt = lower.indexOf("cookie:")
  if (headerAt > 0) {
    const quote = text[headerAt - 1]
    if (quote === "'" || quote === '"') {
      const rest = text.slice(headerAt + "cookie:".length)
      const end = rest.indexOf(quote)
      if (end >= 0) return parseCookieHeader(rest.slice(0, end))
    }
  }
  for (const flag of ["--cookie ", "-b "]) {
    const at = text.indexOf(flag)
    if (at < 0) continue
    const rest = text.slice(at + flag.length).replace(/^[ \t]+/, "")
    const quote = rest[0]
    if (quote !== "'" && quote !== '"') continue
    const end = rest.indexOf(quote, 1)
    if (end > 0) return parseCookieHeader(rest.slice(1, end))
  }
  return null
}

function parseCookieHeader(text: string): Record<string, string> | null {
  let header = text.trim()
  if (header.slice(0, 7).toLowerCase() === "cookie:")
    header = header.slice(7).trim()
  const cookies: Record<string, string> = {}
  for (const pair of header.split(";")) {
    const eq = pair.indexOf("=")
    if (eq < 0) continue
    const name = pair.slice(0, eq).trim()
    // Windows cmd "Copy as cURL (cmd)" escapes the closing quote as ^".
    const value = pair
      .slice(eq + 1)
      .trim()
      .replace(/\^$/, "")
    if (name && value) cookies[name] = value
  }
  return Object.keys(cookies).length > 0 ? cookies : null
}

function isWantedCookie(name: string): boolean {
  return (
    (REQUIRED_GOOGLE_MESSAGES_COOKIES as readonly string[]).includes(name) ||
    OPTIONAL_GOOGLE_MESSAGES_COOKIES.has(name) ||
    name.startsWith("__Secure-") ||
    name.startsWith("__Host-")
  )
}

function isValidCookie(name: string, value: string): boolean {
  if (name.length > 256 || value.length > 16 * 1024) return false
  // eslint-disable-next-line no-control-regex
  return !/[\x00-\x1f\x7f;]/.test(name + value)
}

function isGoogleDomain(domain: string): boolean {
  const host = domain.trim().replace(/^\./, "").toLowerCase()
  return host === "google.com" || host.endsWith(".google.com")
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
