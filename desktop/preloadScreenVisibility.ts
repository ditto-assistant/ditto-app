import { ipcRenderer } from "electron"
import type { IpcRendererEvent } from "electron"

// Channel names repeat screenVisibility.ts: preload must not import main code.
const CHANNEL = "desktop:screen-visibility"
const EVENT_CHANNEL = "desktop:screen-visibility-event"

export interface DesktopScreenVisibilitySnapshot {
  visible: boolean
  source: "electron_power_monitor"
  locked: boolean
  suspended: boolean
  displayAsleep: boolean
  observedAtMs: number
}

function isSnapshot(value: unknown): value is DesktopScreenVisibilitySnapshot {
  if (!value || typeof value !== "object") return false
  const s = value as Record<string, unknown>
  return (
    typeof s.visible === "boolean" &&
    s.source === "electron_power_monitor" &&
    typeof s.locked === "boolean" &&
    typeof s.suspended === "boolean" &&
    typeof s.displayAsleep === "boolean" &&
    typeof s.observedAtMs === "number" &&
    Number.isFinite(s.observedAtMs)
  )
}

export const screenVisibilityPreload = Object.freeze({
  status: () => ipcRenderer.invoke(CHANNEL, "status"),
  onChange(
    callback: (snapshot: DesktopScreenVisibilitySnapshot) => void
  ): () => void {
    const listener = (_event: IpcRendererEvent, value: unknown) => {
      if (isSnapshot(value)) callback(value)
    }
    ipcRenderer.on(EVENT_CHANNEL, listener)
    return () => ipcRenderer.removeListener(EVENT_CHANNEL, listener)
  },
})
