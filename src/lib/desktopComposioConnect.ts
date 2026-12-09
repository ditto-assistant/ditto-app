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
  onOpenFailed?: () => void
  lifetimeMs?: number
}

export function openDesktopExternalComposioConnectWindow(
  options: DesktopComposioConnectOptions = {}
): DesktopComposioConnectWindow {
  let closed = false
  let href = ""
  let opened = false
  let boundConnectionId: string | undefined
  let lifetimeTimer: number | undefined
  let unsubscribeSettled: (() => void) | undefined

  const cleanup = () => {
    if (lifetimeTimer !== undefined) {
      window.clearTimeout(lifetimeTimer)
      lifetimeTimer = undefined
    }
    unsubscribeSettled?.()
    unsubscribeSettled = undefined
  }

  const closeHandle = () => {
    if (closed) return
    closed = true
    cleanup()
  }

  const fail = () => {
    if (closed) return
    closeHandle()
    options.onOpenFailed?.()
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
        closeHandle()
      }, lifetimeMs)
      const openExternal = window.dittoDesktop?.openExternal
      if (!openExternal) {
        fail()
        return
      }
      void openExternal(url)
        .then((result) => {
          if (!result?.ok) fail()
        })
        .catch(() => fail())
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
          closeHandle()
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
 * consent). Driving the popup through Electron's `desktop:oauth-authorize` IPC
 * lets the main process intercept `/settings/apps?composio_connection=complete`
 * before remote UI loads, report accurate closure, and notify the opener via
 * `onReturn` so multi-app bundles advance reliably.
 */
export function openDesktopBundledComposioConnectWindow(
  options: DesktopBundledComposioConnectOptions = {}
): ComposioConnectWindow | null {
  const oauthBridge = window.dittoDesktop?.oauth
  if (!oauthBridge?.authorize) return null

  let closed = false
  let href = ""
  let opened = false
  let returned = false
  let flowId: string | undefined

  const finish = (reason?: "callback" | "dismissed") => {
    if (closed) return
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
          finish(result.ok ? "callback" : "dismissed")
        })
        .catch(() => {
          finish("dismissed")
        })
    },
  }

  return {
    location,
    get closed() {
      return closed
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
