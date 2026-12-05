import { ipcRenderer } from "electron"
import type { IpcRendererEvent } from "electron"

// Channel names are repeated from computerRelay.ts: the preload bundle must not
// import main-process code.
const CHANNEL = "desktop:computer-relay"
const EVENT_CHANNEL = "desktop:computer-relay-event"
const STATES = new Set(["off", "disconnected", "connecting", "connected"])

interface ComputerRelayStatus {
  seq?: number
  state: "off" | "disconnected" | "connecting" | "connected"
  connected: boolean
  enabled: boolean
  localStopped: boolean
  leaseID: string
  hostId: string
  computerId: string
  deviceId: string
  detail: string
  revoked?: boolean
  replaced?: boolean
  disabled?: boolean
  authFailed?: boolean
}

function isStatus(value: unknown): value is ComputerRelayStatus {
  if (!value || typeof value !== "object") return false
  const st = value as Record<string, unknown>
  return (
    STATES.has(st.state as string) &&
    typeof st.connected === "boolean" &&
    typeof st.enabled === "boolean" &&
    typeof st.localStopped === "boolean" &&
    typeof st.leaseID === "string" &&
    typeof st.hostId === "string" &&
    typeof st.computerId === "string" &&
    typeof st.deviceId === "string" &&
    typeof st.detail === "string"
  )
}

const invoke = (operation: string, ...args: unknown[]) =>
  ipcRenderer.invoke(CHANNEL, operation, ...args)

export const computerRelayPreload = Object.freeze({
  status: () => invoke("status"),
  link: (uid: string, token: string, apiBase: string) =>
    invoke("link", String(uid), String(token), String(apiBase)),
  updateToken: (uid: string, token: string, apiBase: string) =>
    invoke("update-token", String(uid), String(token), String(apiBase)),
  unlink: () => invoke("unlink"),
  // Answers a token request (Video Studio asks before each cloud call).
  provideToken: (
    requestId: string,
    uid: string,
    token: string,
    apiBase: string
  ) =>
    invoke(
      "token",
      String(requestId),
      String(uid),
      String(token),
      String(apiBase)
    ),
  onTokenRequest(callback: (requestId: string) => void): () => void {
    const listener = (_event: IpcRendererEvent, value: unknown) => {
      const request = value as { type?: unknown; requestId?: unknown } | null
      if (
        request &&
        typeof request === "object" &&
        request.type === "token-request" &&
        typeof request.requestId === "string"
      )
        callback(request.requestId)
    }
    ipcRenderer.on(EVENT_CHANNEL, listener)
    return () => ipcRenderer.removeListener(EVENT_CHANNEL, listener)
  },
  onStatus(callback: (status: ComputerRelayStatus) => void): () => void {
    const listener = (_event: IpcRendererEvent, value: unknown) => {
      if (isStatus(value)) callback(value)
    }
    ipcRenderer.on(EVENT_CHANNEL, listener)
    return () => ipcRenderer.removeListener(EVENT_CHANNEL, listener)
  },
})
