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

export const GSC_CONNECTOR_SLUG = "google_search_console"

export interface DesktopComposioConnectOptions {
  onOpenFailed?: () => void
}

export function openDesktopExternalComposioConnectWindow(
  options: DesktopComposioConnectOptions = {}
): ComposioConnectWindow {
  let closed = false
  let href = ""
  let opened = false

  const fail = () => {
    if (closed) return
    closed = true
    options.onOpenFailed?.()
  }

  const location = {
    get href() {
      return href
    },
    set href(url: string) {
      href = url
      if (closed || opened || !url) return
      opened = true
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
    close() {
      closed = true
    },
  }
}
