import { BrowserWindow } from "electron"
import { installInteractivePicker } from "./browserPasskeys"
import { passkeySettingsURL } from "./passkeys"

// Both challenge issuance and WebAuthn must run on the same HTTPS origin.
// This window signs in independently. It has no Desktop preload, shared
// cookies, or path back to the privileged renderer with a credential.
// Electron caches partitions until shutdown. Use a fresh session each
// time and fall back to the system browser after the in-app budget.
const maxPrivateSessions = 8
let privateSessions = 0
const windows = new WeakMap<
  BrowserWindow,
  { win: BrowserWindow; touch: () => void }
>()
const opening = new WeakMap<BrowserWindow, Promise<boolean>>()
export async function openPasskeyWindow(
  parent: BrowserWindow,
  channel: string
) {
  const url = passkeySettingsURL(channel)
  if (!url || parent.isDestroyed()) return false
  const pending = opening.get(parent)
  if (pending) return pending
  const existing = windows.get(parent)
  if (existing && !existing.win.isDestroyed()) {
    existing.touch()
    existing.win.focus()
    return true
  }
  const ready = launch(parent, url)
  opening.set(parent, ready)
  try {
    return await ready
  } finally {
    opening.delete(parent)
  }
}

async function launch(parent: BrowserWindow, url: string) {
  if (privateSessions >= maxPrivateSessions) return false
  privateSessions++
  const origin = new URL(url).origin
  const win = new BrowserWindow({
    parent,
    show: false,
    width: 820,
    height: 740,
    title: "Ditto passkeys",
    webPreferences: {
      partition: "passkeys-" + crypto.randomUUID(),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      webviewTag: false,
      devTools: false,
    },
  })
  const wc = win.webContents
  const partition = wc.session
  partition.setPermissionRequestHandler((_wc, _permission, callback) =>
    callback(false)
  )
  partition.setPermissionCheckHandler(() => false)
  const blockDownload = (event: Electron.Event) => event.preventDefault()
  partition.on("will-download", blockDownload)
  wc.setWindowOpenHandler(() => ({ action: "deny" }))
  const restrict = (event: Electron.Event, target: string) => {
    if (!target.startsWith(origin + "/")) event.preventDefault()
  }
  wc.on("will-navigate", restrict)
  wc.on("will-redirect", restrict)
  const dispose = installInteractivePicker(partition, () => [win], [origin])
  let cleaned = false
  const cleanup = () => {
    if (cleaned) return
    cleaned = true
    clearTimeout(timer)
    parent.removeListener("closed", close)
    win.removeListener("closed", cleanup)
    wc.removeListener("before-input-event", touch)
    wc.removeListener("before-mouse-event", touch)
    win.removeListener("focus", touch)
    if (windows.get(parent)?.win === win) windows.delete(parent)
    partition.removeListener("will-download", blockDownload)
    dispose()
    void partition.clearStorageData().catch(() => {})
  }
  const close = () => {
    try {
      if (!win.isDestroyed()) win.destroy()
    } finally {
      cleanup()
    }
  }
  const timer = setTimeout(close, 5 * 60 * 1000)
  const touch = () => {
    if (!cleaned) timer.refresh()
  }
  wc.on("before-input-event", touch)
  wc.on("before-mouse-event", touch)
  win.on("focus", touch)
  parent.once("closed", close)
  win.once("closed", cleanup)
  try {
    await win.loadURL(url)
    if (
      cleaned ||
      win.isDestroyed() ||
      new URL(wc.getURL()).origin !== origin
    ) {
      close()
      return false
    }
    windows.set(parent, { win, touch })
    win.show()
    return true
  } catch {
    close()
    return false
  }
}
