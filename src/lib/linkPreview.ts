import { parseDittoLink } from "@/lib/ditto-links"

export interface ParsedIntentUrl {
  action: string
  siteName: string
  targetUrl?: string
  text?: string
}

export interface CompactLinkFallback {
  domain: string
  title: string
  subtitle?: string
  shortPath: string
  faviconUrl?: string
  intentBadge?: string
}

const PRIVATE_IPV4_PATTERNS = [
  /^127\./,
  /^10\./,
  /^0\./,
  /^169\.254\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^100\.(6[4-9]|[7-9]\d|1[0-1]\d|12[0-7])\./,
]

const URL_IN_TEXT_PATTERN = /https?:\/\/(?:[^\s<>"'`()\]]|\([^()\s<>"'`]*\))+/i

/** Truncate by Unicode code points so supplementary characters (emoji) are never split. */
function truncateCodePoints(
  input: string,
  maxLen: number,
  trimEnd = false
): string {
  const chars = Array.from(input)
  if (chars.length <= maxLen) return input
  const prefix = chars.slice(0, Math.max(0, maxLen - 1)).join("")
  return `${trimEnd ? prefix.trimEnd() : prefix}…`
}

function cleanText(input: string | null | undefined, maxLen = 200): string {
  if (!input) return ""
  const collapsed = input.replace(/\s+/g, " ").trim()
  return truncateCodePoints(collapsed, maxLen, true)
}

function isLocalOrPrivateHost(rawHost: string): boolean {
  const host = rawHost.toLowerCase().replace(/\.$/, "")
  if (!host) return true
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".home.arpa")
  ) {
    return true
  }
  // IPv6 literals arrive wrapped in [...] from URL.hostname in some engines
  // and bare in others; fail closed for raw IPv6 literals (including loopback,
  // link-local, unique-local, IPv4-mapped ::ffff:, and IPv4-compatible forms
  // such as ::10.0.0.1 -> ::a00:1).
  const bare =
    host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host
  if (bare.includes(":")) {
    return true
  }
  if (!host.includes(".") || host.includes("..") || host.startsWith(".")) {
    return true
  }
  if (PRIVATE_IPV4_PATTERNS.some((pattern) => pattern.test(host))) {
    return true
  }
  // Legacy all-numeric IPv4 forms (decimal, octal, 0x hex)
  if (host.split(".").every((label) => /^(?:0x[0-9a-f]+|\d+)$/i.test(label))) {
    return !/^\d{1,3}(\.\d{1,3}){3}$/.test(host)
  }
  return false
}

/**
 * True when `rawHref` is a public HTTP(S) URL that should render as a chat link
 * preview card. Excludes non-HTTP schemes (`mailto:`, `tel:`, `javascript:`),
 * relative/local URLs (`localhost`, private IPs, `.local`), credentials in
 * userinfo, and Ditto internal links (`ditto://`, `ditto-context://`).
 */
export function isPreviewableLinkUrl(
  rawHref: string | null | undefined
): boolean {
  if (!rawHref) return false
  const trimmed = rawHref.trim()
  if (!trimmed || trimmed.length > 4096) return false
  if (trimmed.startsWith("ditto-context://") || parseDittoLink(trimmed)) {
    return false
  }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return false
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return false
  }
  if (parsed.username || parsed.password) {
    return false
  }
  if (isLocalOrPrivateHost(parsed.hostname)) {
    return false
  }
  if (parsed.port && parsed.port !== "80" && parsed.port !== "443") {
    return false
  }
  return true
}

/** True when `raw` is a safe public HTTPS image/favicon URL. */
export function isSafePreviewMediaUrl(raw: string | null | undefined): boolean {
  if (!raw) return false
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > 1024) return false
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return false
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
    return false
  }
  if (parsed.port && parsed.port !== "443") {
    return false
  }
  return !isLocalOrPrivateHost(parsed.hostname)
}

function extractFirstUrlFromText(
  text: string | null | undefined
): string | undefined {
  if (!text) return undefined
  const match = text.match(URL_IN_TEXT_PATTERN)
  if (!match) return undefined
  const candidate = match[0].replace(/[.,;:!?]+$/, "")
  return isPreviewableLinkUrl(candidate) ? candidate : undefined
}

function buildIntent(
  action: string,
  siteName: string,
  rawTarget: string | null,
  rawText: string | null
): ParsedIntentUrl {
  let targetUrl = rawTarget?.trim() || undefined
  if (targetUrl && !isPreviewableLinkUrl(targetUrl)) {
    targetUrl = undefined
  }
  if (!targetUrl && rawText) {
    targetUrl = extractFirstUrlFromText(rawText)
  }
  const text = cleanText(rawText, 240) || undefined
  return { action, siteName, targetUrl, text }
}

/**
 * Detects common social intent / share URLs (e.g. `x.com/intent/post?...`,
 * `linkedin.com/sharing/share-offsite`, `reddit.com/submit`, `t.me/share/url`)
 * and extracts their target URL and/or human-readable draft text so cards never
 * display raw encoded query strings.
 */
export function parseIntentUrl(rawHref: string): ParsedIntentUrl | null {
  let parsed: URL
  try {
    parsed = new URL(rawHref.trim())
  } catch {
    return null
  }
  const host = parsed.hostname.toLowerCase().replace(/\.$/, "")
  const path = parsed.pathname.toLowerCase().replace(/\/+$/, "")
  const q = parsed.searchParams

  if (
    host === "x.com" ||
    host === "www.x.com" ||
    host === "mobile.x.com" ||
    host === "twitter.com" ||
    host === "www.twitter.com" ||
    host === "mobile.twitter.com"
  ) {
    if (
      path === "/intent/post" ||
      path === "/intent/tweet" ||
      path === "/share"
    ) {
      return buildIntent("Post on X", "X", q.get("url"), q.get("text"))
    }
    if (path === "/intent/retweet") {
      const tweetId = q.get("tweet_id")?.trim()
      const target =
        q.get("url") ||
        (tweetId && /^\d+$/.test(tweetId)
          ? `https://x.com/i/web/status/${tweetId}`
          : null)
      return buildIntent("Repost on X", "X", target, q.get("text"))
    }
    if (path === "/intent/like") {
      const tweetId = q.get("tweet_id")?.trim()
      const target =
        q.get("url") ||
        (tweetId && /^\d+$/.test(tweetId)
          ? `https://x.com/i/web/status/${tweetId}`
          : null)
      return buildIntent("Like on X", "X", target, q.get("text"))
    }
    if (path === "/intent/follow") {
      const screenName = q.get("screen_name")?.trim().replace(/^@/, "")
      return {
        action: "Follow on X",
        siteName: "X",
        text: screenName ? `@${screenName}` : undefined,
      }
    }
  }

  if (
    (host === "facebook.com" ||
      host === "www.facebook.com" ||
      host === "m.facebook.com") &&
    (path === "/sharer/sharer.php" || path === "/sharer.php")
  ) {
    return buildIntent(
      "Share on Facebook",
      "Facebook",
      q.get("u"),
      q.get("quote")
    )
  }

  if (
    (host === "linkedin.com" || host === "www.linkedin.com") &&
    (path === "/sharing/share-offsite" || path === "/sharearticle")
  ) {
    return buildIntent(
      "Share on LinkedIn",
      "LinkedIn",
      q.get("url"),
      q.get("title")
    )
  }

  if (
    (host === "reddit.com" ||
      host === "www.reddit.com" ||
      host === "old.reddit.com") &&
    path === "/submit"
  ) {
    return buildIntent(
      "Share on Reddit",
      "Reddit",
      q.get("url"),
      q.get("title")
    )
  }

  if ((host === "t.me" || host === "telegram.me") && path === "/share/url") {
    return buildIntent(
      "Share on Telegram",
      "Telegram",
      q.get("url"),
      q.get("text")
    )
  }

  if (host === "bsky.app" && path === "/intent/compose") {
    return buildIntent("Post on Bluesky", "Bluesky", null, q.get("text"))
  }

  if (
    (host === "threads.net" ||
      host === "www.threads.net" ||
      host === "threads.com" ||
      host === "www.threads.com") &&
    path === "/intent/post"
  ) {
    return buildIntent(
      "Post on Threads",
      "Threads",
      q.get("url"),
      q.get("text")
    )
  }

  if (
    (host === "wa.me" || host === "api.whatsapp.com") &&
    (path === "/send" ||
      (host === "wa.me" && (/^\/\d+$/.test(path) || !!q.get("text"))))
  ) {
    const rawPhone =
      host === "wa.me" && /^\/\d+$/.test(path)
        ? path.slice(1)
        : host === "api.whatsapp.com"
          ? q.get("phone")?.replace(/\D/g, "")
          : undefined
    if (rawPhone) {
      return buildIntent(
        "Message on WhatsApp",
        "WhatsApp",
        null,
        [`+${rawPhone}`, q.get("text")].filter(Boolean).join(" · ")
      )
    }
    return buildIntent("Share on WhatsApp", "WhatsApp", null, q.get("text"))
  }

  return null
}

export function formatDomain(rawHref: string): string {
  try {
    return new URL(rawHref.trim()).hostname
      .toLowerCase()
      .replace(/\.$/, "")
      .replace(/^www\./, "")
  } catch {
    return ""
  }
}

export function formatShortPath(rawHref: string, maxLen = 44): string {
  let parsed: URL
  try {
    parsed = new URL(rawHref.trim())
  } catch {
    return ""
  }
  let pathname = parsed.pathname || ""
  try {
    pathname = decodeURIComponent(pathname)
  } catch {
    // Keep raw pathname if percent-encoding is malformed.
  }
  pathname = pathname.replace(/\/+$/, "")
  if (!pathname || pathname === "/") return ""
  if (Array.from(pathname).length <= maxLen) return pathname
  const segments = pathname.split("/").filter(Boolean)
  if (segments.length >= 2) {
    const first = segments[0]!
    const last = segments[segments.length - 1]!
    const compact = `/${first}/…/${last}`
    if (Array.from(compact).length <= maxLen) return compact
  }
  return truncateCodePoints(pathname, maxLen)
}

export function buildDefaultFaviconUrl(rawHref: string): string | undefined {
  try {
    const parsed = new URL(rawHref.trim())
    const host = parsed.hostname.toLowerCase().replace(/\.$/, "")
    if (!host || isLocalOrPrivateHost(host)) return undefined
    return `https://${host}/favicon.ico`
  } catch {
    return undefined
  }
}

const REGISTRY_SECOND_LEVELS = new Set([
  "ac",
  "co",
  "com",
  "edu",
  "gob",
  "gov",
  "govt",
  "ltd",
  "mil",
  "ne",
  "net",
  "nhs",
  "or",
  "org",
  "plc",
  "sch",
])

/**
 * A subdomain's parent site icon, for hosts like gemini.google.com that serve
 * no /favicon.ico of their own. Undefined for a two-label host.
 */
export function parentDomainFaviconUrl(rawHref: string): string | undefined {
  try {
    const labels = new URL(rawHref.trim()).hostname
      .toLowerCase()
      .replace(/\.$/, "")
      .split(".")
    if (labels.length < 3) return undefined
    const parent = labels.slice(1)
    // example.com.au's parent is the registry suffix com.au, not a site.
    // Without a public-suffix list, a two-label parent whose first label is
    // a common second-level registry name is treated as a suffix.
    if (parent.length === 2 && REGISTRY_SECOND_LEVELS.has(parent[0]!))
      return undefined
    const candidate = `https://${parent.join(".")}/favicon.ico`
    return isSafePreviewMediaUrl(candidate) ? candidate : undefined
  } catch {
    return undefined
  }
}

/** True when `label` is meaningful custom text rather than a raw URL echo. */
export function isCustomLinkLabel(
  label: string | undefined,
  href: string
): boolean {
  const trimmed = cleanText(label, 200)
  if (!trimmed) return false
  const normLabel = trimmed.replace(/\/+$/, "").toLowerCase()
  const normHref = href.trim().replace(/\/+$/, "").toLowerCase()
  if (normLabel === normHref) return false
  if (normHref.startsWith("https://") && normLabel === normHref.slice(8))
    return false
  if (normHref.startsWith("http://") && normLabel === normHref.slice(7))
    return false
  if (/^https?:\/\//i.test(trimmed)) return false
  return true
}

/**
 * Computes compact, human-readable fallback display metadata from a URL (and
 * optional markdown link label) so a card is never blank and never dumps a long
 * raw URL or query string when fetching is pending, fails, or times out.
 */
export function buildCompactLinkFallback(
  rawHref: string,
  markdownLabel?: string
): CompactLinkFallback {
  const intent = parseIntentUrl(rawHref)
  const customLabel = isCustomLinkLabel(markdownLabel, rawHref)
    ? cleanText(markdownLabel, 160)
    : undefined

  if (intent) {
    if (intent.targetUrl) {
      const targetDomain = formatDomain(intent.targetUrl)
      const targetShortPath = formatShortPath(intent.targetUrl)
      return {
        domain: targetDomain || formatDomain(rawHref),
        shortPath: targetShortPath,
        title:
          customLabel ||
          (targetShortPath
            ? `${targetDomain}${targetShortPath}`
            : targetDomain),
        subtitle: intent.text,
        faviconUrl: buildDefaultFaviconUrl(intent.targetUrl),
        intentBadge: intent.action,
      }
    }
    const domain = formatDomain(rawHref)
    return {
      domain,
      shortPath: "",
      title: customLabel || intent.action,
      subtitle: intent.text,
      faviconUrl: buildDefaultFaviconUrl(rawHref),
      intentBadge: intent.action,
    }
  }

  const domain = formatDomain(rawHref)
  const shortPath = formatShortPath(rawHref)
  return {
    domain,
    shortPath,
    title: customLabel || (shortPath ? `${domain}${shortPath}` : domain),
    subtitle: customLabel && shortPath ? shortPath : undefined,
    faviconUrl: buildDefaultFaviconUrl(rawHref),
  }
}
