import { BrowserWindow } from "electron"
import { bindBrowserPasskeys } from "./browserPasskeys"
import { passkeySettingsURL } from "./passkeys"

// Both challenge issuance and WebAuthn must run on the same HTTPS origin.
// This window signs in independently. It has no Desktop preload, shared
// cookies, or path back to the privileged renderer with a credential.
const windows = new WeakMap<BrowserWindow, BrowserWindow>()
export async function openPasskeyWindow(
  parent: BrowserWindow,
  channel: string
) {
  const url = passkeySettingsURL(channel)
  if (!url || parent.isDestroyed()) return false
  const existing = windows.get(parent)
  if (existing && !existing.isDestroyed()) {
    existing.focus()
    return true
  }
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
  windows.set(parent, win)
  const wc = win.webContents
  const partition = wc.session
  partition.setPermissionRequestHandler((_wc, _permission, callback) =>
    callback(false)
  )
  partition.setPermissionCheckHandler(() => false)
  partition.on("will-download", (event) => event.preventDefault())
  wc.setWindowOpenHandler(() => ({ action: "deny" }))
  const restrict = (event: Electron.Event, target: string) => {
    if (!target.startsWith(origin + "/")) event.preventDefault()
  }
  wc.on("will-navigate", restrict)
  wc.on("will-redirect", restrict)
  bindBrowserPasskeys(partition, win, [origin])
  const close = () => {
    if (!win.isDestroyed()) win.destroy()
  }
  const timer = setTimeout(close, 5 * 60 * 1000)
  parent.once("closed", close)
  win.once("closed", () => {
    clearTimeout(timer)
    parent.removeListener("closed", close)
    windows.delete(parent)
    void partition.clearStorageData().catch(() => {})
  })
  try {
    await win.loadURL(url)
    if (win.isDestroyed() || new URL(wc.getURL()).origin !== origin) {
      close()
      return false
    }
    win.show()
    return true
  } catch {
    close()
    return false
  }
}
