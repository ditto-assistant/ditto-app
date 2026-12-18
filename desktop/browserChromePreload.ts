import { contextBridge, ipcRenderer } from "electron"
import { injectBrowserAction } from "electron-chrome-extensions/browser-action"

const ACTION_CHANNEL = "ditto-browser-chrome:action"
const STATE_CHANNEL = "ditto-browser-chrome:state"

// Register <browser-action-list> custom element in the browser toolbar page.
injectBrowserAction()

contextBridge.exposeInMainWorld("dittoBrowserChrome", {
  action: (payload: unknown) => ipcRenderer.invoke(ACTION_CHANNEL, payload),
  onState: (listener: (state: unknown) => void) => {
    if (typeof listener !== "function") return () => {}
    const handler = (_event: unknown, state: unknown) => {
      listener(state)
    }
    ipcRenderer.on(STATE_CHANNEL, handler)
    return () => {
      ipcRenderer.removeListener(STATE_CHANNEL, handler)
    }
  },
})
