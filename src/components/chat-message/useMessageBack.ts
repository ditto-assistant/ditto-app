import { App } from "@capacitor/app"
import { Capacitor } from "@capacitor/core"
import { createEffect } from "solid-js"

// Capacitor otherwise calls WebView.goBack() underneath the modal. A nested
// report dialog and its sheet must share ONE listener: Kobalte sends Escape
// only to its top layer (including a More menu above the sheet).
let activeLayers = 0
let remove: (() => void) | undefined

export function useMessageBack(open: () => boolean) {
  if (Capacitor.getPlatform() !== "android") return
  // Solid 2 (solid-js 2.0.0-rc.19) takes compute, effectFn. The second
  // callback installs the listener and returns its cleanup on close/unmount.
  createEffect(open, (visible) => {
    if (!visible) return
    if (++activeLayers === 1) {
      let disposed = false
      const listener = App.addListener("backButton", () => {
        if (disposed) return
        document.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Escape",
            code: "Escape",
            bubbles: true,
            cancelable: true,
          })
        )
      })
      remove = () => {
        disposed = true
        void listener.then((handle) => handle.remove())
      }
    }
    return () => {
      if (--activeLayers === 0) {
        remove?.()
        remove = undefined
      }
    }
  })
}
