import { BrowserWindow, nativeImage, screen, shell } from "electron"
import type { Rectangle } from "electron"
import { spawn } from "node:child_process"
import { join } from "node:path"
import { createInterface } from "node:readline"
import type { ComputerPermissionPane } from "./computerPermissions"

const SIZE = { width: 322, height: 202 } as const
/** The list of settings on the left of System Settings. */
const SETTINGS_SIDEBAR = 230
/** How far the card sits over the lower edge of System Settings. */
const OVERLAP = 28
/** How long System Settings gets to open before the card shows without it. */
const SETTINGS_MS = 4_000

export interface ComputerPermissionPanelOptions {
  /** The window that asked. The card goes when it is used again. */
  owner: BrowserWindow | null
  pane: ComputerPermissionPane
  /** The app to drag into the list. */
  helperPath: string
  /** Says where System Settings is. */
  settingsFinder: string
  assets: string
  /** The person closed the card themselves. */
  onClose: () => void
  logError: (message: string, error?: unknown) => void
}

/**
 * Hangs the card from the lower edge of System Settings, under the list it is
 * dragged into, so the drag is short and the switches stay in view. Near the
 * bottom of the screen it moves up over the window instead.
 */
export function besideSettings(
  settings: Rectangle,
  area: Rectangle
): Rectangle {
  const { width, height } = SIZE
  const sidebar = Math.min(SETTINGS_SIDEBAR, settings.width / 2)
  const within = (value: number, start: number, room: number) =>
    Math.round(Math.max(start, Math.min(value, start + room)))
  return {
    width,
    height,
    x: within(
      settings.x + sidebar + (settings.width - sidebar - width) / 2,
      area.x,
      area.width - width
    ),
    y: within(
      settings.y + settings.height - OVERLAP,
      area.y,
      area.height - height
    ),
  }
}

/** Calls back with where System Settings is as it moves, or null when hidden. */
export function followSettings(
  finder: string,
  onMove: (settings: Rectangle | null) => void
): () => void {
  const child = spawn(finder, ["settings-window"], {
    stdio: ["pipe", "pipe", "ignore"],
  })
  child.on("error", () => {})
  child.stdin.on("error", () => {})
  createInterface({ input: child.stdout }).on("line", (line) => {
    let value: Partial<Rectangle> | null = null
    try {
      value = JSON.parse(line) as Partial<Rectangle>
    } catch {
      return
    }
    const { x, y, width, height } = value ?? {}
    onMove(
      [x, y, width, height].every(Number.isFinite)
        ? ({ x, y, width, height } as Rectangle)
        : null
    )
  })
  return () => child.stdin.end()
}

export function showComputerPermissionPanel({
  owner,
  pane,
  helperPath,
  settingsFinder,
  assets,
  onClose,
  logError,
}: ComputerPermissionPanelOptions): (() => void) | undefined {
  if (owner?.isDestroyed()) return
  const area = screen.getDisplayNearestPoint(
    screen.getCursorScreenPoint()
  ).workArea
  const panel = new BrowserWindow({
    ...SIZE,
    x: area.x + 16,
    y: area.y + area.height - SIZE.height - 16,
    acceptFirstMouse: true,
    show: false,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    webPreferences: {
      preload: join(assets, "preload.cjs"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  })
  const close = () => {
    if (!panel.isDestroyed()) panel.destroy()
  }
  const timer = setTimeout(close, 180_000)
  let loaded = false
  // Null until System Settings has been seen, or was waited for long enough.
  let visible: boolean | null = null
  const update = () => {
    if (!loaded || visible === null || panel.isDestroyed()) return
    if (!visible) panel.hide()
    else if (!panel.isVisible()) panel.showInactive()
  }
  const late = setTimeout(() => {
    visible ??= true
    update()
  }, SETTINGS_MS)
  const unfollow = followSettings(settingsFinder, (settings) => {
    if (panel.isDestroyed()) return
    if (settings) {
      const { workArea } = screen.getDisplayMatching(settings)
      panel.setBounds(besideSettings(settings, workArea))
      visible = true
    } else if (visible !== null) {
      // Closed, minimized or on another desktop: a card alone means nothing.
      visible = false
    }
    update()
  })
  owner?.once("closed", close)
  owner?.once("focus", close)
  panel.once("closed", () => {
    clearTimeout(timer)
    clearTimeout(late)
    unfollow()
    owner?.removeListener("closed", close)
    owner?.removeListener("focus", close)
  })
  const contents = panel.webContents
  contents.setWindowOpenHandler(() => ({ action: "deny" }))
  contents.on("will-navigate", (event) => event.preventDefault())
  contents.on("will-redirect", (event) => event.preventDefault())
  // Only this local panel can initiate a drag. Never accept a renderer path.
  contents.ipc.on("computer-permission-panel", (event, action: unknown) => {
    if (event.senderFrame !== contents.mainFrame) return
    if (action === "drag") {
      try {
        const icon = nativeImage.createFromPath(join(assets, "icon.png"))
        contents.startDrag({
          file: helperPath,
          icon: icon.resize({ width: 64 }),
        })
      } catch (error) {
        logError("Could not drag Computer Use helper", error)
        shell.showItemInFolder(helperPath)
      }
    } else if (action === "finder") {
      shell.showItemInFolder(helperPath)
    } else if (action === "close") {
      close()
      onClose()
    }
  })
  void panel
    .loadFile(join(assets, "index.html"), { query: { pane } })
    .then(() => {
      loaded = true
      update()
    })
    .catch((error: unknown) => {
      if (!panel.isDestroyed()) {
        logError("Could not load Computer Use panel", error)
        close()
      }
    })
  return close
}
