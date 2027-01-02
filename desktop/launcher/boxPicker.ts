import { BrowserWindow } from "electron"
import { join } from "node:path"
import type { Frame } from "./messageField"
import type { LauncherFile } from "./model"
import { markLauncherWindow } from "./windows"

/** An app reports only the line of text, not the rounded box drawn around it. */
const PADDING = 12
/** The other app waits behind it, so it doesn't stay for good. */
const LIMIT_MS = 60_000

export interface PickableBox {
  /** What the app calls it. Shown to nobody but this Mac's screen reader. */
  name: string
  /** On the screen. */
  frame: Frame
}

/**
 * Lights up the boxes a message could go in, right where they are in the other
 * app, with the message shown faintly in the one that is pointed at. Resolves
 * with the one that was clicked, or null.
 */
export function pickBox(
  assets: string,
  over: Frame,
  boxes: readonly PickableBox[],
  text: string,
  pictures: readonly LauncherFile[]
): Promise<number | null> {
  return new Promise((resolve) => {
    const window = new BrowserWindow({
      x: Math.round(over.x),
      y: Math.round(over.y),
      width: Math.round(over.w),
      height: Math.round(over.h),
      show: false,
      frame: false,
      transparent: true,
      hasShadow: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      title: "Choose where your message goes",
      ...(process.platform === "darwin" ? { type: "panel" } : {}),
      webPreferences: {
        preload: join(assets, "preload.cjs"),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    })
    markLauncherWindow(window)
    if (process.platform === "darwin")
      window.setVisibleOnAllWorkspaces(true, {
        visibleOnFullScreen: true,
        skipTransformProcessType: true,
      })
    let picked: number | null = null
    const timer = setTimeout(() => window.destroy(), LIMIT_MS)
    window.once("closed", () => {
      clearTimeout(timer)
      resolve(picked)
    })
    const { webContents } = window
    webContents.setWindowOpenHandler(() => ({ action: "deny" }))
    webContents.on("will-navigate", (event) => event.preventDefault())
    webContents.on("will-redirect", (event) => event.preventDefault())
    webContents.on("render-process-gone", () => window.destroy())
    webContents.ipc.on("launcher-pick-box", (event, index: unknown) => {
      if (event.senderFrame !== webContents.mainFrame) return
      if (Number.isInteger(index) && boxes[index as number])
        picked = index as number
      window.destroy()
    })
    window.loadFile(join(assets, "index.html")).then(
      () => {
        if (window.isDestroyed()) return
        webContents.send("launcher-boxes", {
          boxes: boxes.map(({ name, frame }) => ({
            name,
            frame: {
              left: frame.x - over.x - PADDING,
              top: frame.y - over.y - PADDING,
              width: frame.w + 2 * PADDING,
              height: frame.h + 2 * PADDING,
            },
          })),
          text,
          pictures: pictures.map(({ type, bytes }) => ({ type, bytes })),
        })
        window.show()
        // Going to another app is a way of saying no.
        window.once("blur", () => {
          if (!window.isDestroyed()) window.destroy()
        })
      },
      () => {
        if (!window.isDestroyed()) window.destroy()
      }
    )
  })
}
