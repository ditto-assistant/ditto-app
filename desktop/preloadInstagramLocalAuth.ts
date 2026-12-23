import { ipcRenderer } from "electron"

// Channel name repeated intentionally so preload never imports main process code.
const CHANNEL = "desktop:instagram-local-auth"

export type DesktopInstagramLocalAuthErrorCode =
  | "unavailable"
  | "cancelled"
  | "timeout"
  | "not_connected"
  | "already_in_progress"
  | "approval_required"
  | "user_presence_unavailable"
  | "user_presence_denied"
  | "stopped"
  | "unauthorized"
  | "failed"

export type DesktopInstagramStorageBackend =
  | "local_chrome_profile"
  | "unavailable"

export type DesktopInstagramWriteApprovalMode =
  | "always_ask"
  | "allow_autonomous"

export interface DesktopInstagramLocalPolicy {
  readonly requireUserPresence: boolean
  readonly writeApprovalMode: DesktopInstagramWriteApprovalMode
}

export interface DesktopInstagramLocalAccount {
  readonly username: string
  readonly name: string
  readonly profileUrl?: string
}

export interface DesktopInstagramLocalStatus {
  readonly connected: boolean
  readonly browserAvailable: boolean
  readonly storageBackend: DesktopInstagramStorageBackend
  readonly pendingAuth: boolean
  readonly userPresenceSupported: boolean
  readonly account: DesktopInstagramLocalAccount | null
  readonly connectedAt: string | null
  readonly policy: DesktopInstagramLocalPolicy
}

export interface DesktopInstagramLocalDisconnect {
  readonly disconnected: true
  readonly clearedBrowserSession: boolean
}

export type DesktopInstagramLocalResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: DesktopInstagramLocalAuthErrorCode }

const VALID_CODES = new Set<string>([
  "unavailable",
  "cancelled",
  "timeout",
  "not_connected",
  "already_in_progress",
  "approval_required",
  "user_presence_unavailable",
  "user_presence_denied",
  "stopped",
  "unauthorized",
  "failed",
])

function toCode(value: unknown): DesktopInstagramLocalAuthErrorCode {
  return typeof value === "string" && VALID_CODES.has(value)
    ? (value as DesktopInstagramLocalAuthErrorCode)
    : "failed"
}

function sanitizeAccount(raw: unknown): DesktopInstagramLocalAccount | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  if (typeof r.username !== "string" || typeof r.name !== "string") return null
  return {
    username: r.username,
    name: r.name,
    ...(typeof r.profileUrl === "string" ? { profileUrl: r.profileUrl } : {}),
  }
}

function sanitizePolicy(raw: unknown): DesktopInstagramLocalPolicy {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { requireUserPresence: false, writeApprovalMode: "always_ask" }
  }
  const r = raw as Record<string, unknown>
  return {
    requireUserPresence: r.requireUserPresence === true,
    writeApprovalMode:
      r.writeApprovalMode === "allow_autonomous"
        ? "allow_autonomous"
        : "always_ask",
  }
}

function sanitizeStatus(raw: unknown): DesktopInstagramLocalStatus | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  return {
    connected: r.connected === true,
    browserAvailable: r.browserAvailable === true,
    storageBackend:
      r.storageBackend === "local_chrome_profile"
        ? "local_chrome_profile"
        : "unavailable",
    pendingAuth: r.pendingAuth === true,
    userPresenceSupported: r.userPresenceSupported === true,
    account: sanitizeAccount(r.account),
    connectedAt: typeof r.connectedAt === "string" ? r.connectedAt : null,
    policy: sanitizePolicy(r.policy),
  }
}

function sanitizeDisconnect(
  raw: unknown
): DesktopInstagramLocalDisconnect | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  if (r.disconnected !== true) return null
  return {
    disconnected: true,
    clearedBrowserSession: r.clearedBrowserSession === true,
  }
}

async function invokeStatus(
  operation: "status" | "connect" | "update-policy",
  payload?: unknown
): Promise<DesktopInstagramLocalResult<DesktopInstagramLocalStatus>> {
  try {
    const res = (await ipcRenderer.invoke(CHANNEL, operation, payload)) as {
      ok?: boolean
      value?: unknown
      code?: unknown
    } | null
    if (!res || res.ok !== true) {
      return { ok: false, code: toCode(res?.code) }
    }
    const sanitized = sanitizeStatus(res.value)
    if (!sanitized) return { ok: false, code: "failed" }
    return { ok: true, value: sanitized }
  } catch {
    return { ok: false, code: "failed" }
  }
}

export const instagramLocalAuthPreload = {
  status: (): Promise<
    DesktopInstagramLocalResult<DesktopInstagramLocalStatus>
  > => invokeStatus("status"),

  connect: (): Promise<
    DesktopInstagramLocalResult<DesktopInstagramLocalStatus>
  > => invokeStatus("connect"),

  async cancel(): Promise<DesktopInstagramLocalResult<boolean>> {
    try {
      const res = (await ipcRenderer.invoke(CHANNEL, "cancel")) as {
        ok?: boolean
        value?: unknown
        code?: unknown
      } | null
      if (!res || res.ok !== true) {
        return { ok: false, code: toCode(res?.code) }
      }
      return { ok: true, value: Boolean(res.value) }
    } catch {
      return { ok: false, code: "failed" }
    }
  },

  async openSession(): Promise<DesktopInstagramLocalResult<boolean>> {
    try {
      const res = (await ipcRenderer.invoke(CHANNEL, "open-session")) as {
        ok?: boolean
        value?: unknown
        code?: unknown
      } | null
      if (!res || res.ok !== true) {
        return { ok: false, code: toCode(res?.code) }
      }
      return { ok: true, value: Boolean(res.value) }
    } catch {
      return { ok: false, code: "failed" }
    }
  },

  async disconnect(): Promise<
    DesktopInstagramLocalResult<DesktopInstagramLocalDisconnect>
  > {
    try {
      const res = (await ipcRenderer.invoke(CHANNEL, "disconnect")) as {
        ok?: boolean
        value?: unknown
        code?: unknown
      } | null
      if (!res || res.ok !== true) {
        return { ok: false, code: toCode(res?.code) }
      }
      const sanitized = sanitizeDisconnect(res.value)
      if (!sanitized) return { ok: false, code: "failed" }
      return { ok: true, value: sanitized }
    } catch {
      return { ok: false, code: "failed" }
    }
  },

  updatePolicy(patch: {
    requireUserPresence?: boolean
    writeApprovalMode?: DesktopInstagramWriteApprovalMode
  }): Promise<DesktopInstagramLocalResult<DesktopInstagramLocalStatus>> {
    const cleanPatch: {
      requireUserPresence?: boolean
      writeApprovalMode?: DesktopInstagramWriteApprovalMode
    } = {}
    if (typeof patch?.requireUserPresence === "boolean") {
      cleanPatch.requireUserPresence = patch.requireUserPresence
    }
    if (
      patch?.writeApprovalMode === "always_ask" ||
      patch?.writeApprovalMode === "allow_autonomous"
    ) {
      cleanPatch.writeApprovalMode = patch.writeApprovalMode
    }
    return invokeStatus("update-policy", cleanPatch)
  },
}
