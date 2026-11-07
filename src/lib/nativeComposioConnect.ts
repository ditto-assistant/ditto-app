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

const CALLBACK_PATH = "/settings/apps"

/** Ditto's own Firebase sites and their PR preview channels, nothing else. */
const FIREBASE_CALLBACK_HOST =
  /^(?:ditto-app-dev|ditto-v2)(?:--pr-?[1-9]\d*-[a-z0-9-]+)?\.web\.app$/

/**
 * Hosts the backend can send a native callback to: production and its
 * first-party aliases, Firebase preview channels, and local development.
 */
function isDittoCallbackHost(url: URL): boolean {
  const host = url.hostname.toLowerCase()
  if (host === "heyditto.ai" || host.endsWith(".heyditto.ai"))
    return url.protocol === "https:"
  if (FIREBASE_CALLBACK_HOST.test(host)) return url.protocol === "https:"
  return host === "localhost" || host === "127.0.0.1"
}

/**
 * Whether a URL is Ditto's own Composio callback. A provider or third-party
 * page carrying the same query must not end the flow early.
 */
export function isComposioCallbackURL(value: string | undefined): boolean {
  if (!value) return false
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return false
  }
  return (
    isDittoCallbackHost(url) &&
    url.pathname === CALLBACK_PATH &&
    url.searchParams.get(NATIVE_COMPOSIO_CALLBACK_PARAM) === "complete"
  )
}

const GOOGLE_TOOLKIT = /^(google|gmail)/i

/** Google blocks OAuth in embedded WebViews, so it needs the system browser. */
export function needsSystemBrowser(scope: string): boolean {
  return GOOGLE_TOOLKIT.test(scope)
}

/**
 * Only one native browser can be on screen, and `InAppBrowser.close()` closes
 * whichever one is showing. A new flow therefore replaces the last one and
 * waits for its teardown to finish before it listens or presents anything, so
 * an old flow's close can never reach its successor's sheet.
 */
let activeHandle: { dispose: () => Promise<void> } | undefined
let lastTeardown: Promise<void> = Promise.resolve()

/**
 * `browserClosed` events still owed by browsers a flow closed itself, after
 * that flow stopped listening. The plugin delivers them to whoever listens
 * next, so a replacement consumes them instead of reading one as its own
 * dismissal. Each expires so a lost event cannot swallow a real one later.
 */
const STALE_CLOSE_TTL_MS = 3_000
let staleCloses: number[] = []

function expectStaleClose(now = Date.now()): void {
  staleCloses.push(now + STALE_CLOSE_TTL_MS)
}

function consumeStaleClose(now = Date.now()): boolean {
  staleCloses = staleCloses.filter((expiry) => expiry > now)
  return staleCloses.shift() !== undefined
}

/** Test-only: forget owed close events between cases. */
export function resetNativeComposioConnectForTests(): void {
  staleCloses = []
  activeHandle = undefined
  lastTeardown = Promise.resolve()
}

export function openNativeComposioConnectWindow(
  scope: string,
  options: NativeComposioConnectOptions = {}
): ComposioConnectWindow {
  void activeHandle?.dispose()
  const ready = lastTeardown

  let closed = false
  let opened = false
  let returned = false
  let listeners: PluginListenerHandle[] = []
  let presenting: Promise<void> | undefined
  let disposal: Promise<void> | undefined

  const removeListeners = async () => {
    const current = listeners
    listeners = []
    await Promise.all(
      current.map((listener) => listener.remove().catch(() => undefined))
    )
  }

  let sawClose = false

  /**
   * Closes this flow's browser after its listeners are gone. Unless this flow
   * already saw its own close, the event it triggers is owed to whoever
   * listens next.
   */
  const closeBrowser = async () => {
    if (sawClose) return
    expectStaleClose()
    try {
      await InAppBrowser.close()
    } catch {
      // Nothing was on screen, so no close event is coming.
      staleCloses.pop()
    }
  }

  /**
   * Ends this flow once. A presentation still in flight is allowed to finish
   * first, so a close requested meanwhile closes the sheet it produced rather
   * than running before it and leaving that sheet orphaned.
   */
  const dispose = () => {
    if (disposal) return disposal
    closed = true
    if (activeHandle === handle) activeHandle = undefined
    disposal = (async () => {
      await presenting
      await removeListeners()
      if (opened) await closeBrowser()
    })()
    lastTeardown = lastTeardown.then(() => disposal)
    return disposal
  }

  const handle = { dispose }
  activeHandle = handle

  const finish = (reason: "callback" | "dismissed") => {
    if (closed) return
    if (!returned) {
      returned = true
      options.onReturn?.(reason)
    }
    void dispose()
  }

  const present = async (url: string) => {
    await ready
    if (closed) return
    const systemBrowser = needsSystemBrowser(scope)
    // A predecessor's close can still be delivered after its teardown
    // resolved; those events are owed (see staleCloses) and not this flow's.
    listeners.push(
      await InAppBrowser.addListener("browserClosed", () => {
        if (consumeStaleClose()) return
        if (!opened) return
        sawClose = true
        finish("dismissed")
      })
    )
    if (!systemBrowser) {
      listeners.push(
        await InAppBrowser.addListener(
          "browserPageNavigationCompleted",
          (event) => {
            if (opened && isComposioCallbackURL(event.url)) finish("callback")
          }
        )
      )
    }
    if (closed) return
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
      if (presenting || closed) return
      // A link that fails to open must end the flow, or callers polling
      // `closed` would wait on a browser that never appeared.
      presenting = present(url).catch(() => finish("dismissed"))
    },
  }

  return {
    location,
    get closed() {
      return closed
    },
    close() {
      void dispose()
    },
  }
}
