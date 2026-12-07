import { ipcRenderer } from "electron"
import type { IpcRendererEvent } from "electron"
import type { DesktopComputerLocalPolicyStatus } from "../src/types/desktop"

// Channel names repeat desktop/computerKillSwitch.ts: preload must not import main code.
const CHANNEL = "desktop:computer-local-policy"
const EVENT_CHANNEL = "desktop:computer-local-policy-event"

function isStatus(value: unknown): value is DesktopComputerLocalPolicyStatus {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  return (
    typeof record.supported === "boolean" &&
    typeof record.platform === "string" &&
    typeof record.hotkey === "string" &&
    typeof record.localStopped === "boolean" &&
    Array.isArray(record.deniedApps) &&
    Array.isArray(record.builtinDeniedApps)
  )
}

const listeners = new Set<(status: DesktopComputerLocalPolicyStatus) => void>()
ipcRenderer.on(EVENT_CHANNEL, (_event: IpcRendererEvent, value: unknown) => {
  if (!isStatus(value)) return
  for (const listener of listeners) listener(value)
})

const invoke = (operation: string, ...args: unknown[]) =>
  ipcRenderer.invoke(CHANNEL, operation, ...args)

export const computerKillSwitchPreload = Object.freeze({
  status: () => invoke("status"),
  stop: (reason?: string) => invoke("stop", reason),
  resume: () => invoke("resume"),
  addDeniedApp: (app: string) => invoke("add-denied-app", app),
  removeDeniedApp: (app: string) => invoke("remove-denied-app", app),
  setDeniedApps: (apps: string[]) => invoke("set-denied-apps", apps),
  readLog: (limit?: number) => invoke("read-log", limit),
  onStatus(
    callback: (status: DesktopComputerLocalPolicyStatus) => void
  ): () => void {
    listeners.add(callback)
    return () => listeners.delete(callback)
  },
})
