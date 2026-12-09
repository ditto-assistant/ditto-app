/**
 * System-browser Composio OAuth handoff for Ditto Desktop (Electron).
 *
 * Embedded Electron BrowserWindows do not have access to macOS iCloud Keychain
 * or browser-synced Google passkeys (and unsigned/current desktop builds do not
 * hold the Touch ID WebAuthn keychain entitlement), so Google OAuth passkey
 * challenges cannot prompt inside an Electron popup. Opening the backend-minted
 * authorization link in the user's default browser lets the OS and browser
 * handle passkeys and Touch ID natively, matching Desktop's browserSignIn flow.
 */

import type { ComposioConnectWindow } from "@/lib/nativeComposioConnect"
import { shareableAppOrigin } from "@/lib/spaceLink"

export const GSC_CONNECTOR_SLUG = "google_search_console"
export const DESKTOP_COMPOSIO_CONNECT_LIFETIME_MS = 15 * 60_000
const COMPOSIO_CALLBACK_PATH = "/settings/apps"

const settledListeners = new Set<(connectionId: string) => void>()

export function notifyDesktopComposioConnectionSettled(
  connectionId: string
): void {
  if (!connectionId) return
  for (const listener of [...settledListeners]) {
    listener(connectionId)
  }
}

export function onDesktopComposioConnectionSettled(
  listener: (connectionId: string) => void
): () => void {
  settledListeners.add(listener)
  return () => {
    settledListeners.delete(listener)
  }
}

export interface DesktopComposioConnectWindow extends ComposioConnectWindow {
  bindConnectionId?: (connectionId: string) => void
}

export function bindDesktopComposioConnection(
  popup: ComposioConnectWindow | null | undefined,
  connectionId: string
): void {
  if (!popup || !connectionId) return
  const candidate = popup as DesktopComposioConnectWindow
  candidate.bindConnectionId?.(connectionId)
}

export interface DesktopComposioConnectOptions {
  onReturn?: (reason: "callback" | "dismissed") => void
  onOpenFailed?: () => void
  /**
   * On bundled Desktop (`ditto-desktop://app`), fall back to the embedded
   * desktop OAuth popup if `openExternal` fails to launch the system browser.
   */
  fallbackToBundledPopup?: boolean
  /**
   * On non-bundled Desktop origins, fall back to a regular popup window if
   * `openExternal` fails to launch the system browser.
   */
  fallbackToWebPopup?: (url: string) => ComposioConnectWindow | null
  lifetimeMs?: number
}

export function openDesktopExternalComposioConnectWindow(
  options: DesktopComposioConnectOptions = {}
): DesktopComposioConnectWindow {
  let closed = false
  let href = ""
  let opened = false
  let returned = false
  let boundConnectionId: string | undefined
  let lifetimeTimer: number | undefined
  let unsubscribeSettled: (() => void) | undefined
  let fallbackWindow: DesktopComposioConnectWindow | null = null

  const cleanup = () => {
    if (lifetimeTimer !== undefined) {
      window.clearTimeout(lifetimeTimer)
      lifetimeTimer = undefined
    }
    unsubscribeSettled?.()
    unsubscribeSettled = undefined
  }

  const closeHandle = (reason?: "callback" | "dismissed") => {
    if (closed) return
    closed = true
    cleanup()
    const activeFallback = fallbackWindow
    fallbackWindow = null
    activeFallback?.close()
    if (reason && !returned) {
      returned = true
      options.onReturn?.(reason)
    }
  }

  const fail = (url?: string) => {
    if (closed) return
    if (options.fallbackToBundledPopup && url) {
      const popup = openDesktopBundledComposioConnectWindow({
        onReturn: (reason) => closeHandle(reason),
      })
      if (popup) {
        fallbackWindow = popup
        if (boundConnectionId) {
          popup.bindConnectionId?.(boundConnectionId)
        }
        popup.location.href = url
        return
      }
    }
    if (options.fallbackToWebPopup && url) {
      const popup = options.fallbackToWebPopup(url)
      if (popup) {
        fallbackWindow = popup
        return
      }
    }
    options.onOpenFailed?.()
    closeHandle("dismissed")
  }

  const lifetimeMs = options.lifetimeMs ?? DESKTOP_COMPOSIO_CONNECT_LIFETIME_MS

  const location = {
    get href() {
      return href
    },
    set href(url: string) {
      href = url
      if (closed || opened || !url) return
      opened = true
      // The system browser cannot report when its authorization tab is
      // abandoned; bound the handle lifetime so consumers release and stop
      // polling if neither completion nor explicit cancel arrives.
      lifetimeTimer = window.setTimeout(() => {
        lifetimeTimer = undefined
        closeHandle("dismissed")
      }, lifetimeMs)
      const openExternal = window.dittoDesktop?.openExternal
      if (!openExternal) {
        fail(url)
        return
      }
      void openExternal(url)
        .then((result) => {
          if (!result?.ok) fail(url)
        })
        .catch(() => fail(url))
    },
  }

  return {
    location,
    get closed() {
      return fallbackWindow ? fallbackWindow.closed : closed
    },
    bindConnectionId(connectionId: string) {
      if (closed || !connectionId) return
      boundConnectionId = connectionId
      fallbackWindow?.bindConnectionId?.(connectionId)
      unsubscribeSettled?.()
      unsubscribeSettled = onDesktopComposioConnectionSettled((settledId) => {
        if (settledId === boundConnectionId) {
          closeHandle("callback")
        }
      })
    },
    close() {
      closeHandle()
    },
  }
}

export interface DesktopBundledComposioConnectOptions {
  /**
   * Called once when the main-process popup intercepts Ditto's hosted Composio
   * callback or closes without completing, before `closed` reports true.
   */
  onReturn?: (reason: "callback" | "dismissed") => void
}

/**
 * Bundled Desktop (`ditto-desktop://app`) Composio connect handle.
 *
 * The backend sends Composio callbacks to its hosted `AppBaseURL()` rather than
 * `ditto-desktop://app`, so a renderer `window.open` popup cannot share
 * `localStorage` with the opener (and COOP severs `popup.closed` after Google
 * consent). Driving the flow through Electron's `desktop:oauth-authorize` IPC
 * lets the main process either open the default system browser (when gated on)
 * with popup fallback or intercept `/settings/apps?composio_connection=complete`
 * in an embedded popup, report accurate closure, and notify the opener via
 * `onReturn` so multi-app bundles advance reliably.
 */
export function openDesktopBundledComposioConnectWindow(
  options: DesktopBundledComposioConnectOptions = {}
): DesktopComposioConnectWindow | null {
  const oauthBridge = window.dittoDesktop?.oauth
  if (!oauthBridge?.authorize) return null

  let closed = false
  let href = ""
  let opened = false
  let returned = false
  let flowId: string | undefined
  let boundConnectionId: string | undefined
  let unsubscribeSettled: (() => void) | undefined

  const cleanup = () => {
    unsubscribeSettled?.()
    unsubscribeSettled = undefined
  }

  const finish = (reason?: "callback" | "dismissed") => {
    if (closed) return
    cleanup()
    if (reason && !returned) {
      returned = true
      closed = true
      options.onReturn?.(reason)
      return
    }
    closed = true
  }

  const location = {
    get href() {
      return href
    },
    set href(url: string) {
      href = url
      if (closed || opened || !url) return
      opened = true
      flowId =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2)}`
      const activeFlowId = flowId
      void oauthBridge
        .authorize({
          authorizationUrl: url,
          redirectUri: `${shareableAppOrigin()}${COMPOSIO_CALLBACK_PATH}`,
          flowId: activeFlowId,
        })
        .then((result) => {
          if (closed) return
          finish(result.ok ? "callback" : "dismissed")
        })
        .catch(() => {
          if (closed) return
          finish("dismissed")
        })
    },
  }

  return {
    location,
    get closed() {
      return closed
    },
    bindConnectionId(connectionId: string) {
      if (closed || !connectionId) return
      boundConnectionId = connectionId
      unsubscribeSettled?.()
      unsubscribeSettled = onDesktopComposioConnectionSettled((settledId) => {
        if (settledId === boundConnectionId) {
          const activeFlowId = flowId
          finish("callback")
          if (activeFlowId) {
            void oauthBridge.cancel(activeFlowId)
          }
        }
      })
    },
    close() {
      const activeFlowId = flowId
      finish()
      if (activeFlowId) {
        void oauthBridge.cancel(activeFlowId)
      }
    },
  }
}
