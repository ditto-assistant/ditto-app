/**
 * The hosted Composio flow inside the native (Capacitor) app.
 *
 * A WKWebView answers `window.open` with null, so the desktop-style popup the
 * web app opens never exists on iOS: every Composio connect stopped at "Allow
 * pop-ups" before the backend was even asked for a link (FB-27). The native
 * app instead shows the backend-minted link in `@capacitor/inappbrowser`, the
 * same plugin the Slack, GitHub and Discord connects already use.
 *
 * The handle returned here is shaped like the slice of `Window` the connect
 * callers already drive — assign `location.href`, poll `closed`, call
 * `close()` — so each caller keeps one code path for both platforms:
 *
 * - Most toolkits open in an in-app WebView. Composio returns to
 *   `/settings/apps?composio_connection=complete`; the handle sees that
 *   navigation, closes the sheet and reports `closed`, which is exactly what
 *   the web callers already treat as "refresh and check".
 * - Google refuses OAuth inside embedded WebViews (`disallowed_useragent`), so
 *   Google toolkits open in the system browser (SFSafariViewController /
 *   Custom Tabs). That view reports no URLs; the callback page there shows the
 *   "you can close this window" notice and closing the sheet ends the flow.
 */

import type { PluginListenerHandle } from "@capacitor/core"
import {
  DefaultSystemBrowserOptions,
  DefaultWebViewOptions,
  InAppBrowser,
  iOSViewStyle,
} from "@capacitor/inappbrowser"

/**
 * Mirrors `COMPOSIO_CALLBACK_PARAM` in composioConnectFlow, which imports this
 * module; a test keeps the two equal.
 */
export const NATIVE_COMPOSIO_CALLBACK_PARAM = "composio_connection"

/** The part of `Window` the Composio connect callers use. */
export interface ComposioConnectWindow {
  readonly location: { href: string }
  readonly closed: boolean
  close(): void
}

export interface NativeComposioConnectOptions {
  /** Label for the in-app browser's dismiss button. */
  closeButtonText?: string
  /**
   * Called once when the hosted flow lands on Ditto's callback (WebView) or
   * the person dismisses the system browser, before `closed` reports true.
   */
  onReturn?: (reason: "callback" | "dismissed") => void
}

/** Whether a URL is Ditto's Composio callback, on any first-party origin. */
export function isComposioCallbackURL(value: string | undefined): boolean {
  if (!value) return false
  try {
    return (
      new URL(value).searchParams.get(NATIVE_COMPOSIO_CALLBACK_PARAM) ===
      "complete"
    )
  } catch {
    return false
  }
}

const GOOGLE_TOOLKIT = /^(google|gmail)/i

/** Google blocks OAuth in embedded WebViews, so it needs the system browser. */
export function needsSystemBrowser(scope: string): boolean {
  return GOOGLE_TOOLKIT.test(scope)
}

/** Only one native browser can be on screen; a new flow replaces the last. */
let activeHandle: { dispose: () => Promise<void> } | undefined

export function openNativeComposioConnectWindow(
  scope: string,
  options: NativeComposioConnectOptions = {}
): ComposioConnectWindow {
  void activeHandle?.dispose()

  let closed = false
  let opened = false
  let returned = false
  let listeners: PluginListenerHandle[] = []

  const removeListeners = async () => {
    const current = listeners
    listeners = []
    await Promise.all(
      current.map((handle) => handle.remove().catch(() => undefined))
    )
  }

  const finish = (reason: "callback" | "dismissed") => {
    if (closed) return
    if (!returned) {
      returned = true
      options.onReturn?.(reason)
    }
    closed = true
    void removeListeners()
    if (activeHandle === handle) activeHandle = undefined
  }

  const closeBrowser = async () => {
    try {
      await InAppBrowser.close()
    } catch {
      // Already dismissed, or never presented.
    }
  }

  const handle = {
    dispose: async () => {
      closed = true
      await removeListeners()
      if (opened) await closeBrowser()
    },
  }
  activeHandle = handle

  const present = async (url: string) => {
    if (closed) return
    const systemBrowser = needsSystemBrowser(scope)
    listeners.push(
      await InAppBrowser.addListener("browserClosed", () => finish("dismissed"))
    )
    if (!systemBrowser) {
      listeners.push(
        await InAppBrowser.addListener(
          "browserPageNavigationCompleted",
          (event) => {
            if (!isComposioCallbackURL(event.url)) return
            finish("callback")
            void closeBrowser()
          }
        )
      )
    }
    if (closed) {
      await removeListeners()
      return
    }
    opened = true
    if (systemBrowser) {
      await InAppBrowser.openInSystemBrowser({
        url,
        options: DefaultSystemBrowserOptions,
      })
      return
    }
    await InAppBrowser.openInWebView({
      url,
      options: {
        ...DefaultWebViewOptions,
        clearCache: false,
        clearSessionCache: false,
        closeButtonText: options.closeButtonText ?? "Cancel",
        showNavigationButtons: false,
        android: { ...DefaultWebViewOptions.android, hardwareBack: true },
        iOS: {
          ...DefaultWebViewOptions.iOS,
          viewStyle: iOSViewStyle.FULL_SCREEN,
        },
      },
    })
  }

  let href = ""
  const location = {
    get href() {
      return href
    },
    set href(url: string) {
      href = url
      // A link that fails to open must end the flow, or callers polling
      // `closed` would wait on a browser that never appeared.
      present(url).catch(() => finish("dismissed"))
    },
  }

  return {
    location,
    get closed() {
      return closed
    },
    close() {
      if (closed) return
      closed = true
      void handle.dispose()
      if (activeHandle === handle) activeHandle = undefined
    },
  }
}
