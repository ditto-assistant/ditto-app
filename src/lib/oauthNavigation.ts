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

export interface OpenSignInPopupOptions {
  /**
   * On Ditto Desktop (Electron), open the authorization URL in the user's
   * default system browser instead of an embedded BrowserWindow so passkeys
   * and existing browser sessions work. Falls back to the embedded popup if
   * the system browser cannot open the URL.
   */
  useDesktopSystemBrowser?: boolean
  onFallbackToPopup?: () => void
  /**
   * Called when both the system browser launch and the embedded popup fallback
   * fail to open, so callers can stop polling and show an actionable error.
   */
  onOpenFailed?: () => void
}

const desktopExternalSignInPopups = new WeakSet<Window>()

export function isDesktopExternalSignInPopup(
  popup: Window | null | undefined
): boolean {
  return Boolean(popup && desktopExternalSignInPopups.has(popup))
}

export const DESKTOP_EXTERNAL_SIGN_IN_LIFETIME_MS = 15 * 60_000

function createDesktopExternalSignInPopup(
  features: string,
  options?: Pick<OpenSignInPopupOptions, "onFallbackToPopup" | "onOpenFailed">
): Window {
  let closed = false
  let href = ""
  let opened = false
  let fallbackPopup: Window | null = null
  let lifetimeTimer: ReturnType<typeof setTimeout> | undefined

  const clearLifetimeTimer = () => {
    if (lifetimeTimer !== undefined) {
      clearTimeout(lifetimeTimer)
      lifetimeTimer = undefined
    }
  }

  // Runs only inside Electron (`window.dittoDesktop.platform === "electron"`),
  // where `setWindowOpenHandler` handles popup creation without browser
  // user-gesture expiry, avoiding a blank popup flash on every successful
  // `openExternal` call while still reporting `onOpenFailed` if blocked.
  const openFallback = (url: string) => {
    if (closed) return
    clearLifetimeTimer()
    const popup = window.open(url, "_blank", features)
    severOpener(popup)
    if (popup) {
      fallbackPopup = popup
      options?.onFallbackToPopup?.()
    } else {
      closed = true
      options?.onOpenFailed?.()
    }
  }

  const location = {
    get href() {
      return href
    },
    set href(url: string) {
      href = url
      if (closed || opened || !url) return
      opened = true
      lifetimeTimer = setTimeout(() => {
        lifetimeTimer = undefined
        closed = true
      }, DESKTOP_EXTERNAL_SIGN_IN_LIFETIME_MS)
      const openExternal = window.dittoDesktop?.openExternal
      if (!openExternal) {
        openFallback(url)
        return
      }
      void openExternal(url)
        .then((result) => {
          if (!result?.ok) openFallback(url)
        })
        .catch(() => {
          openFallback(url)
        })
    },
  }

  const handle = {
    location,
    opener: null,
    get closed() {
      return fallbackPopup ? fallbackPopup.closed : closed
    },
    focus() {
      fallbackPopup?.focus?.()
    },
    close() {
      closed = true
      clearLifetimeTimer()
      fallbackPopup?.close?.()
      fallbackPopup = null
    },
  } as unknown as Window
  desktopExternalSignInPopups.add(handle)
  return handle
}

/**
 * Opens a blank sign-in window inside the user's click (popup blockers allow
 * nothing later), with its opener already cut. When `useDesktopSystemBrowser`
 * is enabled on Ditto Desktop, returns a system-browser handle that opens the
 * URL in the OS default browser and falls back to the embedded popup if
 * launching the browser fails.
 */
export function openSignInPopup(
  features = "width=600,height=720",
  options?: OpenSignInPopupOptions
): Window | null {
  if (
    options?.useDesktopSystemBrowser &&
    typeof window !== "undefined" &&
    window.dittoDesktop?.platform === "electron" &&
    typeof window.dittoDesktop.openExternal === "function"
  ) {
    return createDesktopExternalSignInPopup(features, options)
  }
  const popup = window.open("about:blank", "_blank", features)
  severOpener(popup)
  return popup
}
