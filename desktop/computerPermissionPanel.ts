import { BrowserWindow, nativeImage, screen, shell } from "electron"
import type { WebContents } from "electron"
import { join } from "node:path"
import type { ComputerPermissionPane } from "./computerPermissions"

export function showComputerPermissionPanel(
  sender: WebContents,
  pane: ComputerPermissionPane,
  helperPath: string,
  assets: string,
  logError: (message: string, error?: unknown) => void
) {
  const owner = BrowserWindow.fromWebContents(sender)
  if (!owner || owner.isDestroyed()) return
  const area = screen.getDisplayNearestPoint(
    screen.getCursorScreenPoint()
  ).workArea
  const width = 322
  const height = 216
  const panel = new BrowserWindow({
    width,
    height,
    x: area.x + 16,
    y: area.y + area.height - height - 16,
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
  owner.once("closed", close)
  owner.once("focus", close)
  panel.once("closed", () => {
    clearTimeout(timer)
    owner.removeListener("closed", close)
    owner.removeListener("focus", close)
  })
  const contents = panel.webContents
  contents.setWindowOpenHandler(() => ({ action: "deny" }))
  contents.on("will-navigate", (event) => event.preventDefault())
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
    } else if (action === "close" || action === "done") {
      close()
      if (action === "done" && !owner.isDestroyed()) owner.show()
    }
  })
  void panel
    .loadFile(join(assets, "index.html"), { query: { pane } })
    .then(() => {
      if (!panel.isDestroyed()) panel.showInactive()
    })
    .catch((error: unknown) => {
      if (!panel.isDestroyed()) {
        logError("Could not load Computer Use panel", error)
        close()
      }
    })
  return close
}
