export const DESKTOP_OAUTH_CALLBACK_URL_BASE = "ditto://oauth/callback"

const MOBILE_USER_AGENT_PATTERN = /Android|iPhone|iPad|iPod|Mobile/i

/**
 * Returns true when running in a standard desktop web browser (macOS, Windows,
 * or Linux) rather than a mobile browser or Capacitor WebView.
 */
export function isDesktopBrowserPlatform(
  userAgent = typeof navigator !== "undefined" ? navigator.userAgent : "",
  maxTouchPoints = typeof navigator !== "undefined"
    ? (navigator.maxTouchPoints ?? 0)
    : 0
): boolean {
  if (!userAgent) return false
  // iPadOS Safari defaults to a desktop "Macintosh" UA while advertising >1 touch points.
  if (/Macintosh/i.test(userAgent) && maxTouchPoints > 1) return false
  return !MOBILE_USER_AGENT_PATTERN.test(userAgent)
}

/**
 * Builds the registered `ditto://oauth/callback` return URL carrying the
 * hosted callback URL (including its OAuth code/error and state query params)
 * back into Ditto Desktop. Returns null for non-HTTP(S) or credentialed URLs.
 */
export function buildDesktopOAuthCallbackUrl(
  hostedCallbackUrl: string
): string | null {
  let parsed: URL
  try {
    parsed = new URL(hostedCallbackUrl)
  } catch {
    return null
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return null
  }
  if (parsed.username || parsed.password) {
    return null
  }
  const returnUrl = new URL(DESKTOP_OAUTH_CALLBACK_URL_BASE)
  returnUrl.searchParams.set("callback_url", parsed.href)
  return returnUrl.toString()
}

/**
 * Picks the custom URL scheme handoff target for an OAuth callback page when
 * there is no `window.opener` and the page is not inside Capacitor:
 * - Desktop browsers hand back to Ditto Desktop via `ditto://oauth/callback`
 * - Mobile browsers keep the existing `ai.omniaura.ditto://` Capacitor scheme
 */
export function resolveOAuthReturnUrl(options: {
  hostedCallbackUrl: string
  nativeMobileUrl: string
  userAgent?: string
  maxTouchPoints?: number
}): string {
  if (isDesktopBrowserPlatform(options.userAgent, options.maxTouchPoints)) {
    const desktopUrl = buildDesktopOAuthCallbackUrl(options.hostedCallbackUrl)
    if (desktopUrl) return desktopUrl
  }
  return options.nativeMobileUrl
}
