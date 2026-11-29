import { ipcRenderer } from "electron"
import type { IpcRendererEvent } from "electron"

// Channel names are repeated from securityKeyBridge.ts: the preload bundle
// must not import main-process code.
const CHANNEL = "desktop:security-key"
const EVENT_CHANNEL = "desktop:security-key-event"
const STATES = new Set([
  "unsupported",
  "off",
  "disconnected",
  "connecting",
  "connected",
])
const STAGES = new Set(["awaiting_approval", "waiting_for_key", "pin_required"])

interface SecurityKeyPendingRequest {
  requestId: string
  operation: "get" | "create"
  origin: string
  topOrigin: string
  crossOrigin: boolean
  rpId: string
  rpName: string
  userName: string
  userDisplayName: string
  userVerification: string
  stage: "awaiting_approval" | "waiting_for_key" | "pin_required"
  timeoutMs: number
  createdAt: number
}

interface SecurityKeyBridgeStatus {
  supported: boolean
  platform: string
  enabled: boolean
  state: "unsupported" | "off" | "disconnected" | "connecting" | "connected"
  connected: boolean
  busy: boolean
  pendingRequest: SecurityKeyPendingRequest | null
}

function isPendingRequest(value: unknown): value is SecurityKeyPendingRequest {
  if (!value || typeof value !== "object") return false
  const r = value as Record<string, unknown>
  return (
    typeof r.requestId === "string" &&
    (r.operation === "get" || r.operation === "create") &&
    typeof r.origin === "string" &&
    typeof r.topOrigin === "string" &&
    typeof r.crossOrigin === "boolean" &&
    typeof r.rpId === "string" &&
    typeof r.rpName === "string" &&
    typeof r.userName === "string" &&
    typeof r.userDisplayName === "string" &&
    typeof r.userVerification === "string" &&
    STAGES.has(r.stage as string) &&
    typeof r.timeoutMs === "number" &&
    typeof r.createdAt === "number"
  )
}

function isStatus(value: unknown): value is SecurityKeyBridgeStatus {
  if (!value || typeof value !== "object") return false
  const st = value as Record<string, unknown>
  return (
    typeof st.supported === "boolean" &&
    typeof st.platform === "string" &&
    typeof st.enabled === "boolean" &&
    STATES.has(st.state as string) &&
    typeof st.connected === "boolean" &&
    typeof st.busy === "boolean" &&
    (st.pendingRequest === null || isPendingRequest(st.pendingRequest))
  )
}

const invoke = (operation: string, ...args: unknown[]) =>
  ipcRenderer.invoke(CHANNEL, operation, ...args)

// Every operation main accepts, and nothing else (see runtime/security-key-host.cjs).
export const securityKeyBridgePreload = Object.freeze({
  status: () => invoke("status"),
  setEnabled: (enabled: boolean) => invoke("set-enabled", enabled === true),
  link: (uid: string, token: string, apiBase: string) =>
    invoke("link", String(uid), String(token), String(apiBase)),
  unlink: () => invoke("unlink"),
  approveRequest: (requestId: string, opts?: { pin?: string }) =>
    invoke(
      "approve-request",
      String(requestId),
      opts && typeof opts.pin === "string" ? { pin: opts.pin } : undefined
    ),
  denyRequest: (requestId: string) => invoke("deny-request", String(requestId)),
  onStatus(callback: (status: SecurityKeyBridgeStatus) => void): () => void {
    const listener = (_event: IpcRendererEvent, value: unknown) => {
      if (isStatus(value)) callback(value)
    }
    ipcRenderer.on(EVENT_CHANNEL, listener)
    return () => ipcRenderer.removeListener(EVENT_CHANNEL, listener)
  },
})
