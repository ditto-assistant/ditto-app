import { ipcRenderer } from "electron"
import type { IpcRendererEvent } from "electron"

// Channel names are repeated from edgeNode.ts: the preload bundle must not
// import main-process code.
const CHANNEL = "desktop:edge-node"
const EVENT_CHANNEL = "desktop:edge-node-event"
const STATES = new Set(["off", "waiting_for_lane", "running", "error"])

interface EdgeNodeStatus {
  enabled: boolean
  state: "off" | "waiting_for_lane" | "running" | "error"
  nodeId: string | null
  heldObjects: number
  heldBytes: number
  quotaBytes: number
  lastPollAt: number | null
  nextAttemptAt: number | null
}

const count = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && value >= 0
const timeOrNull = (value: unknown) => value === null || count(value)

function isStatus(value: unknown): value is EdgeNodeStatus {
  if (!value || typeof value !== "object") return false
  const status = value as Record<string, unknown>
  return (
    typeof status.enabled === "boolean" &&
    STATES.has(status.state as string) &&
    (status.nodeId === null || typeof status.nodeId === "string") &&
    count(status.heldObjects) &&
    count(status.heldBytes) &&
    count(status.quotaBytes) &&
    timeOrNull(status.lastPollAt) &&
    timeOrNull(status.nextAttemptAt)
  )
}

const invoke = (operation: string, ...args: unknown[]) =>
  ipcRenderer.invoke(CHANNEL, operation, ...args)

// Every operation main accepts, and nothing else (see runtime/edge-node.cjs).
export const edgeNodePreload = Object.freeze({
  status: () => invoke("status"),
  setEnabled: (enabled: boolean) => invoke("set-enabled", enabled === true),
  onStatus(callback: (status: EdgeNodeStatus) => void): () => void {
    const listener = (_event: IpcRendererEvent, value: unknown) => {
      if (isStatus(value)) callback(value)
    }
    ipcRenderer.on(EVENT_CHANNEL, listener)
    return () => ipcRenderer.removeListener(EVENT_CHANNEL, listener)
  },
})
