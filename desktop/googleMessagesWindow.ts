import {
  bindBrowserPasskeys,
  GOOGLE_PASSKEY_ORIGINS,
} from "./identity/browserPasskeys"
import { randomUUID } from "node:crypto"
import { BrowserWindow, session } from "electron"
import type { WebContents } from "electron"
import {
  createSecureWebPreferences,
  isGoogleMessagesSignInNavigationURL,
} from "./security"

export function messagesOrigin(raw: string): string | null {
  if (!isGoogleMessagesSignInNavigationURL(raw)) return null
  const url = new URL(raw)
  return url.port ? null : url.origin
}

// One private Google-hosted session per active Desktop login. Neither the
// renderer nor the bridge receives cookies, tokens, page content or URLs.
export class GoogleMessagesWindow {
  private active?: {
    owner: string
    partition: Electron.Session
    window?: BrowserWindow
  }

  async clear() {
    const current = this.active
    this.active = undefined
    if (!current) return
    current.window?.destroy()
    await current.partition.clearData()
  }

  async open(owner: string, register: (contents: WebContents) => void) {
    if (!owner || (this.active && this.active.owner !== owner)) return false
    if (!this.active) {
      // No persist: prefix. A failed cleanup or a rapid account switch
      // cannot cause the next login to reuse the prior partition.
      const partition = session.fromPartition("gm-private-" + randomUUID())
      partition.setPermissionRequestHandler((_wc, _permission, answer) =>
        answer(false)
      )
      partition.setPermissionCheckHandler(() => false)
      partition.on("will-download", (event) => event.preventDefault())
      this.active = { owner, partition }
    }
    const current = this.active
    if (current.window && !current.window.isDestroyed()) {
      if (current.window.isMinimized()) current.window.restore()
      current.window.show()
      current.window.focus()
      return true
    }
    const win = new BrowserWindow({
      title: "Google Messages",
      width: 1024,
      height: 800,
      webPreferences: {
        ...createSecureWebPreferences({ devTools: false }),
        session: current.partition,
      },
    })
    bindBrowserPasskeys(current.partition, win, GOOGLE_PASSKEY_ORIGINS)
    current.window = win
    const contents = win.webContents
    register(contents)
    win.once("closed", () => {
      if (current.window === win) current.window = undefined
    })
    win.on("page-title-updated", (e) => e.preventDefault())
    contents.setWindowOpenHandler(() => ({ action: "deny" }))
    const guard = (event: Electron.Event, url: string) => {
      if (!messagesOrigin(url)) event.preventDefault()
    }
    contents.on("will-navigate", guard)
    contents.on("will-redirect", guard)
    contents.on("did-navigate", (_event, url) => {
      const origin = messagesOrigin(url)
      if (origin) win.setTitle("Google Messages — " + origin)
    })
    try {
      await contents.loadURL("https://messages.google.com/web/")
      return this.active === current && current.window === win
    } catch {
      if (!win.isDestroyed()) win.destroy()
      return false
    }
  }
}
