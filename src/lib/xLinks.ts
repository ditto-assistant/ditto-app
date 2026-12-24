import { InAppBrowser } from "@capacitor/inappbrowser"
import type { ChatOpenTarget } from "@/api/sendPresentation"
import { isDesktopApp, isNativePlatform } from "@/lib/platform"

export interface ResolvedXLink {
  provider: "x"
  appName: "X"
  /** Strictly view-only native X deep link (`twitter://status?id=<digits>`). */
  deepLink?: string
  /** Strictly view-only HTTPS web fallback URL (`https://x.com/...`). */
  webUrl?: string
}

export interface ResolveXLinkInput {
  openTarget?: ChatOpenTarget | null
  account?: string | null
  targetPostId?: string | null
  targetAuthor?: string | null
  action?: "post" | "reply" | "quote" | "repost" | "dm" | null
  arguments?: Record<string, unknown> | null
  result?: unknown
}

const X_NUMERIC_ID = /^\d{1,25}$/
const X_HANDLE = /^[A-Za-z0-9_]{1,15}$/
const X_CONV_ID = /^[A-Za-z0-9_-]{1,64}$/

// Strictly view-only native X status deep link (never compose/write intents).
const ALLOWED_X_DEEP_LINK = /^twitter:\/\/status\?id=\d{1,25}$/
const ALLOWED_X_WEB_HOSTS = new Set(["x.com", "twitter.com"])
const X_STATUS_PATH =
  /^\/(?:([A-Za-z0-9_]{1,15})|i\/web)\/status\/(\d{1,25})\/?$/
const X_DM_PATH = /^\/messages\/([A-Za-z0-9_-]{1,64})\/?$/

// eslint-disable-next-line no-control-regex -- rejecting control characters in URLs is intentional
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/

function isValidXDeepLink(url: string | null | undefined): string | undefined {
  const trimmed = url?.trim()
  if (!trimmed || CONTROL_CHAR_RE.test(trimmed)) return undefined
  return ALLOWED_X_DEEP_LINK.test(trimmed) ? trimmed : undefined
}

function isValidXWebUrl(url: string | null | undefined): string | undefined {
  const trimmed = url?.trim()
  if (!trimmed || CONTROL_CHAR_RE.test(trimmed)) return undefined
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== "https:") return undefined
    if (parsed.username || parsed.password) return undefined
    if (!ALLOWED_X_WEB_HOSTS.has(parsed.hostname.toLowerCase())) {
      return undefined
    }
    // Only allow strictly view-only status or DM conversation paths;
    // reject /intent/tweet, /compose/post, or arbitrary query strings.
    const path = parsed.pathname
    if (!X_STATUS_PATH.test(path) && !X_DM_PATH.test(path)) {
      return undefined
    }
    if (parsed.search || parsed.hash) return undefined
    return parsed.href
  } catch {
    return undefined
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function unwrapRecords(
  result: unknown
): ReadonlyArray<Record<string, unknown> | undefined> {
  const top = asRecord(result)
  if (!top) return []
  return [
    top,
    asRecord(top.data),
    asRecord(top.result),
    asRecord(top.post),
    asRecord(top.tweet),
    asRecord(top.dm),
  ]
}

function readString(
  records: ReadonlyArray<Record<string, unknown> | undefined>,
  keys: readonly string[]
): string {
  for (const record of records) {
    if (!record) continue
    for (const key of keys) {
      const value = record[key]
      if (typeof value === "string" && value.trim()) return value.trim()
    }
  }
  return ""
}

function cleanHandle(raw: string | null | undefined): string {
  const stripped = (raw ?? "").trim().replace(/^@/, "")
  return X_HANDLE.test(stripped) ? stripped : ""
}

/**
 * Resolves a strictly view-only native X deep link + HTTPS web fallback URL
 * for a sent tweet, reply, quote, repost, or DM card. Uses the exact same
 * contract as `resolveChatAppLink` (`Open in <App>`).
 *
 * Returns null when no valid view-only target can be constructed so callers
 * hide the "Open in X" button.
 */
export function resolveXLink(input: ResolveXLinkInput): ResolvedXLink | null {
  const target = input.openTarget ?? undefined
  const resultRecords = unwrapRecords(input.result)

  let deepLink = isValidXDeepLink(target?.deepLink)
  let webUrl = isValidXWebUrl(target?.webUrl)

  if (!deepLink && !webUrl) {
    const resultHandle = cleanHandle(
      readString(resultRecords, ["author_handle", "handle", "username"]) ||
        target?.handle ||
        input.account
    )

    // 1. Sent X DM conversation link (web-only; never carries message text).
    // Check DM conversation IDs before generic numeric `id` so a DM event's
    // numeric ID is never misclassified as a post status page.
    const convId =
      target?.conversationId?.trim() ||
      readString(resultRecords, ["dm_conversation_id", "conversation_id"])
    if (X_CONV_ID.test(convId)) {
      webUrl = `https://x.com/messages/${encodeURIComponent(convId)}`
    }

    // 2. Prefer a confirmed sent post/tweet ID from the applied tool result.
    if (!deepLink && !webUrl && input.action !== "dm") {
      const sentPostId =
        target?.postId?.trim() ||
        readString(resultRecords, ["tweet_id", "post_id", "status_id", "id"])
      if (X_NUMERIC_ID.test(sentPostId)) {
        deepLink = `twitter://status?id=${sentPostId}`
        webUrl = resultHandle
          ? `https://x.com/${resultHandle}/status/${sentPostId}`
          : `https://x.com/i/web/status/${sentPostId}`
      }
    }

    // 3. Parse a validated status URL returned in the result.
    if (!deepLink && !webUrl) {
      const rawUrl = readString(resultRecords, [
        "url",
        "post_url",
        "tweet_url",
        "web_url",
        "webUrl",
      ])
      const validUrl = isValidXWebUrl(rawUrl)
      if (validUrl) {
        webUrl = validUrl
        const parsed = new URL(validUrl)
        const match = X_STATUS_PATH.exec(parsed.pathname)
        if (match?.[2]) {
          deepLink = `twitter://status?id=${match[2]}`
        }
      }
    }

    // 4. Fallback for reply/quote/repost target post context (view-only).
    if (!deepLink && !webUrl && input.targetPostId) {
      const targetId = input.targetPostId.trim()
      if (X_NUMERIC_ID.test(targetId)) {
        const targetHandle = cleanHandle(input.targetAuthor)
        deepLink = `twitter://status?id=${targetId}`
        webUrl = targetHandle
          ? `https://x.com/${targetHandle}/status/${targetId}`
          : `https://x.com/i/web/status/${targetId}`
      }
    }
  }

  deepLink = isValidXDeepLink(deepLink)
  webUrl = isValidXWebUrl(webUrl)
  if (!deepLink && !webUrl) return null

  return {
    provider: "x",
    appName: "X",
    deepLink,
    webUrl,
  }
}

/**
 * Selects the anchor `href` for the current platform, matching
 * `preferredChatAppHref`:
 * - Native mobile & Desktop prefer the native deep link (with web fallback).
 * - Web browsers prefer the HTTPS web URL (which triggers Universal/App Links
 *   on mobile web without showing a broken scheme dialog).
 */
export function preferredXHref(target: ResolvedXLink): string {
  if (isNativePlatform() || isDesktopApp()) {
    return target.deepLink ?? target.webUrl ?? ""
  }
  return target.webUrl ?? target.deepLink ?? ""
}

/**
 * Opens a resolved X link in view-only mode (never posts, approves, or opens
 * a compose intent). Tries the native deep link on Desktop/Mobile first and
 * falls back to the HTTPS web URL if X is not installed or opening fails.
 */
export async function openXLink(target: ResolvedXLink): Promise<boolean> {
  if (isDesktopApp()) {
    if (target.deepLink) {
      try {
        const res = await window.dittoDesktop?.openExternal(target.deepLink)
        if (res?.ok) return true
      } catch {
        // Fall through to HTTPS web fallback.
      }
    }
    if (target.webUrl) {
      try {
        const res = await window.dittoDesktop?.openExternal(target.webUrl)
        return res?.ok === true
      } catch {
        return false
      }
    }
    return false
  }

  if (isNativePlatform()) {
    if (target.deepLink) {
      try {
        await InAppBrowser.openInExternalBrowser({ url: target.deepLink })
        return true
      } catch {
        // X app not installed or scheme rejected — fall back to HTTPS web URL.
      }
    }
    if (target.webUrl) {
      try {
        await InAppBrowser.openInExternalBrowser({ url: target.webUrl })
        return true
      } catch {
        return false
      }
    }
    return false
  }

  // Browsers cannot reliably report whether an unhandled custom scheme opened;
  // open only the validated HTTPS web URL and return false when it is absent.
  const url = target.webUrl
  if (!url) return false
  if (typeof window !== "undefined") {
    window.open(url, "_blank", "noopener,noreferrer")
    return true
  }
  return false
}
