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
const PHASES = new Set([
  "awaiting_approval",
  "touch_required",
  "pin_required",
  "working",
])

interface SecurityKeyPendingRequest {
  requestId: string
  operation: "get" | "create"
  origin: string
  rpId: string
  rpName?: string
  userName?: string
  crossOrigin: boolean
  userVerification?: string
  requestedAt: number
  phase: "awaiting_approval" | "touch_required" | "pin_required" | "working"
  pinError?: string
}

interface SecurityKeyBridgeStatus {
  supported: boolean
  platform: string
  enabled: boolean
  state: "unsupported" | "off" | "disconnected" | "connecting" | "connected"
  connected: boolean
  helperAvailable: boolean
  pendingRequest: SecurityKeyPendingRequest | null
}

function isPendingRequest(value: unknown): value is SecurityKeyPendingRequest {
  if (!value || typeof value !== "object") return false
  const r = value as Record<string, unknown>
  return (
    typeof r.requestId === "string" &&
    (r.operation === "get" || r.operation === "create") &&
    typeof r.origin === "string" &&
    typeof r.crossOrigin === "boolean" &&
    typeof r.rpId === "string" &&
    (r.rpName === undefined || typeof r.rpName === "string") &&
    (r.userName === undefined || typeof r.userName === "string") &&
    (r.userVerification === undefined ||
      typeof r.userVerification === "string") &&
    PHASES.has(r.phase as string) &&
    typeof r.requestedAt === "number" &&
    (r.pinError === undefined || typeof r.pinError === "string")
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
    typeof st.helperAvailable === "boolean" &&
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
      opts && typeof opts.pin === "string" && opts.pin.length > 0
        ? { pin: opts.pin }
        : undefined
    ),
  completeVault: (
    id: string,
    uid: string,
    answer: Record<string, string | undefined>
  ) => invoke("complete-vault", id, uid, answer),
  denyRequest: (requestId: string) => invoke("deny-request", String(requestId)),
  onStatus(callback: (status: SecurityKeyBridgeStatus) => void): () => void {
    const listener = (_event: IpcRendererEvent, value: unknown) => {
      if (isStatus(value)) callback(value)
    }
    ipcRenderer.on(EVENT_CHANNEL, listener)
    return () => ipcRenderer.removeListener(EVENT_CHANNEL, listener)
  },
})
