import type { WebContents } from "electron"

export type DesktopEditCommand = "undo" | "redo"

/** Offer custom editors their existing shortcut before native text history. */
export async function runDesktopEditCommand(
  contents: WebContents,
  command: DesktopEditCommand,
  isMac: boolean
): Promise<void> {
  if (contents.isDestroyed()) return
  const shortcut = {
    key: "z",
    code: "KeyZ",
    ctrlKey: !isMac,
    metaKey: isMac,
    shiftKey: command === "redo",
    bubbles: true,
    cancelable: true,
  }
  const handled = await contents.executeJavaScript(
    `document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", ${JSON.stringify(shortcut)})) === false`
  )
  if (!handled && !contents.isDestroyed()) contents[command]()
}
