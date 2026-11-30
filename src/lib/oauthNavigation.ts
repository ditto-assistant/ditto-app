/**
 * Safe navigation for third-party sign-in flows (DITTO-3203).
 *
 * An authorization URL comes from the server, but the server builds it from
 * metadata a third party (an MCP server the user, or a model, pasted) chose.
 * The sign-in window starts as `about:blank`, which shares this app's origin,
 * so navigating it to a `javascript:` or `data:` URL would run that party's
 * script as Ditto. Only https is followed; plain http only on this machine
 * (local development), or on this page's own origin in a simulator build
 * served over the LAN.
 */

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"])

/** The URL when it is safe to send a browser window to, else undefined. */
export function safeAuthorizationURL(raw: string): string | undefined {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return undefined
  }
  if (url.protocol === "https:") return url.href
  if (url.protocol !== "http:") return undefined
  if (LOOPBACK_HOSTS.has(url.hostname)) return url.href
  // Matches connectNativeApp's simulator allowance: the exact origin this
  // page was served from, never another LAN host.
  if (
    import.meta.env.VITE_SIMULATOR === "true" &&
    typeof window !== "undefined" &&
    url.origin === window.location.origin
  )
    return url.href
  return undefined
}

/** Thrown when the server hands back an authorization URL that is unsafe. */
export class UnsafeAuthorizationURLError extends Error {
  constructor() {
    super("unsafe authorization URL")
    this.name = "UnsafeAuthorizationURLError"
  }
}

/** safeAuthorizationURL, throwing instead of returning undefined. */
export function requireSafeAuthorizationURL(raw: string): string {
  const url = safeAuthorizationURL(raw)
  if (!url) throw new UnsafeAuthorizationURLError()
  return url
}

/**
 * Cuts a sign-in window's link back to this tab, so the sign-in page it is
 * sent to cannot redirect Ditto (reverse tabnabbing). Call it on every window
 * before navigating it to an authorization URL, including one opened
 * elsewhere and handed in. Completion is detected by polling the server,
 * never through `window.opener`.
 */
export function severOpener(popup: Window | null | undefined): void {
  if (!popup) return
  try {
    popup.opener = null
  } catch {
    // A browser that refuses the write has already severed it.
  }
}

/**
 * Opens a blank sign-in window inside the user's click (popup blockers allow
 * nothing later), with its opener already cut.
 */
export function openSignInPopup(
  features = "width=600,height=720"
): Window | null {
  const popup = window.open("about:blank", "_blank", features)
  severOpener(popup)
  return popup
}
