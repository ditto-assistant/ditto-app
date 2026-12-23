import { ipcRenderer } from "electron"
import type { IpcRendererEvent } from "electron"

// Channel names are repeated from egressTunnel.ts: the preload bundle must not
// import main-process code.
const CHANNEL = "desktop:egress-tunnel"
const EVENT_CHANNEL = "desktop:egress-tunnel-event"
const STATES = new Set(["off", "disconnected", "connecting", "connected"])

interface EgressTunnelStatus {
  enabled: boolean
  state: "off" | "disconnected" | "connecting" | "connected"
  connected: boolean
  replaced?: boolean
  deviceKind?: string
  leaseExpiresAt?: string
  activeStreams: number
  totalStreams: number
  bytesSent: number
  bytesReceived: number
  timezone: string
  locale: string
  platform: string
}

const nonNegative = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && value >= 0

function isStatus(value: unknown): value is EgressTunnelStatus {
  if (!value || typeof value !== "object") return false
  const st = value as Record<string, unknown>
  return (
    typeof st.enabled === "boolean" &&
    STATES.has(st.state as string) &&
    typeof st.connected === "boolean" &&
    nonNegative(st.activeStreams) &&
    nonNegative(st.totalStreams) &&
    nonNegative(st.bytesSent) &&
    nonNegative(st.bytesReceived) &&
    typeof st.timezone === "string" &&
    typeof st.locale === "string" &&
    typeof st.platform === "string"
  )
}

const invoke = (operation: string, ...args: unknown[]) =>
  ipcRenderer.invoke(CHANNEL, operation, ...args)

// Every operation main accepts, and nothing else (see runtime/egress-tunnel-host.cjs).
export const egressTunnelPreload = Object.freeze({
  status: () => invoke("status"),
  setEnabled: (enabled: boolean) => invoke("set-enabled", enabled === true),
  link: (uid: string, token: string, apiBase: string) =>
    invoke("link", String(uid), String(token), String(apiBase)),
  unlink: () => invoke("unlink"),
  refreshEnv: () => invoke("refresh-env"),
  onStatus(callback: (status: EgressTunnelStatus) => void): () => void {
    const listener = (_event: IpcRendererEvent, value: unknown) => {
      if (isStatus(value)) callback(value)
    }
    ipcRenderer.on(EVENT_CHANNEL, listener)
    return () => ipcRenderer.removeListener(EVENT_CHANNEL, listener)
  },
})
