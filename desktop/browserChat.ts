import { spawn } from "node:child_process"
import { createInterface } from "node:readline"
import type { BrowserWindow } from "electron"
import { createSecureWebPreferences } from "./security"

export const CHAT_FRAME = "ditto-browser-chat"
export type ChatHost = { launcher: string; pid: number }

export function chatBounds(host: Electron.Rectangle, compact: boolean) {
  const width = compact ? 144 : Math.min(540, host.width - 32)
  const height = compact
    ? 46
    : Math.min(380, Math.floor(host.height * 0.42) - 20)
  return {
    x: host.x + host.width - width - 16,
    y: host.y + host.height - height - 10,
    width,
    height,
  }
}

export function chatOptions(): Electron.BrowserWindowConstructorOptions {
  return {
    // An attached NSWindow raises the entire Desktop above Chrome when
    // the user types. Keep this panel independent and follow the host below.
    type: "panel",
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: false,
    title: "Ditto Chat",
    webPreferences: {
      ...createSecureWebPreferences({ devTools: false }),
      preload: undefined,
      backgroundThrottling: false,
    },
  }
}

const overlays = new WeakMap<BrowserWindow, (mini: boolean) => void>()

export function sizeBrowserChat(parent: BrowserWindow, mini: boolean) {
  const resize = overlays.get(parent)
  resize?.(mini)
  return Boolean(resize)
}

// Chrome is a separate application. A child window alone drops behind it on
// activation. Float only while this Desktop process or its managed Chrome owns focus.
export function bindBrowserChat(
  parent: BrowserWindow,
  child: BrowserWindow,
  host: ChatHost
) {
  let compact = false
  let ready = false
  let active = false
  const sync = () => {
    if (child.isDestroyed() || parent.isDestroyed()) return
    if (!ready || !parent.isVisible() || parent.isMinimized()) {
      if (child.isVisible()) child.hide()
      return
    }
    child.setBounds(chatBounds(parent.getContentBounds(), compact))
    if (!child.isVisible()) child.show()
    // Demote the window with its parent when another app becomes active.
    // Hiding it instead loses keyboard focus during Space transitions.
    if (child.isAlwaysOnTop() !== active)
      child.setAlwaysOnTop(active, "floating")
  }
  const resize = (mini: boolean) => {
    ready = true
    compact = mini
    sync()
  }
  overlays.set(parent, resize)
  const events = [
    "move",
    "resize",
    "restore",
    "show",
    "hide",
    "minimize",
    "enter-full-screen",
    "leave-full-screen",
  ] as const
  const emitter: NodeJS.EventEmitter = parent
  for (const event of events) emitter.on(event, sync)
  const watcher = spawn(
    host.launcher,
    ["--watch-chat", String(process.pid), String(host.pid)],
    { stdio: ["pipe", "pipe", "ignore"] }
  )
  const lines = createInterface({ input: watcher.stdout })
  lines.on("line", (line) => {
    active = line === "show"
    sync()
  })
  const stop = () => {
    if (!child.isDestroyed()) child.close()
  }
  watcher.once("error", stop)
  watcher.once("exit", stop)
  parent.once("closed", stop)
  parent.webContents.once("render-process-gone", stop)
  parent.webContents.once("did-navigate", stop)
  child.once("closed", () => {
    if (overlays.get(parent) === resize) overlays.delete(parent)
    for (const event of events) emitter.removeListener(event, sync)
    parent.removeListener("closed", stop)
    if (!parent.isDestroyed()) {
      parent.webContents.removeListener("render-process-gone", stop)
      parent.webContents.removeListener("did-navigate", stop)
    }
    lines.close()
    watcher.stdin.end()
  })
}
