import { ipcRenderer } from "electron"
import type { IpcRendererEvent } from "electron"
import type {
  DesktopComputerPermissionPane,
  DesktopComputerPermissionsStatus,
} from "../src/types/desktop"

// Channel names repeat desktop/computerPermissions.ts: preload must not import main code.
const CHANNEL = "desktop:computer-permissions"
const EVENT_CHANNEL = "desktop:computer-permissions-event"

function isStatus(value: unknown): value is DesktopComputerPermissionsStatus {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  return (
    typeof record.supported === "boolean" &&
    typeof record.platform === "string" &&
    typeof record.helperBundleId === "string" &&
    typeof record.helperRunning === "boolean" &&
    typeof record.checked === "boolean" &&
    typeof record.accessibility === "boolean" &&
    typeof record.screenRecording === "boolean" &&
    (record.checkedAt === null || typeof record.checkedAt === "string") &&
    (record.error === null || typeof record.error === "string")
  )
}

const listeners = new Set<(status: DesktopComputerPermissionsStatus) => void>()
ipcRenderer.on(EVENT_CHANNEL, (_event: IpcRendererEvent, value: unknown) => {
  if (!isStatus(value)) return
  for (const listener of listeners) listener(value)
})

const invoke = (operation: string, ...args: unknown[]) =>
  ipcRenderer.invoke(CHANNEL, operation, ...args)

export const computerPermissionsPreload = Object.freeze({
  setAvailable: (available: boolean) =>
    invoke("set-available", available === true),
  status: () => invoke("status"),
  check: () => invoke("check"),
  openSystemSettings: (pane: DesktopComputerPermissionPane) =>
    invoke(
      "open-settings",
      pane === "accessibility" || pane === "screenRecording" ? pane : ""
    ),
  restartHelper: () => invoke("restart-helper"),
  revealHelper: () => invoke("reveal-helper"),
  onStatus(
    callback: (status: DesktopComputerPermissionsStatus) => void
  ): () => void {
    listeners.add(callback)
    return () => listeners.delete(callback)
  },
})
