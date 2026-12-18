import { ipcRenderer } from "electron"

// Channel name is intentionally repeated here: preload must not import main code.
const CHANNEL = "desktop:x-local-auth"

export type DesktopXLocalAuthErrorCode =
  | "unavailable"
  | "cancelled"
  | "timeout"
  | "not_connected"
  | "disallowed_host"
  | "already_in_progress"
  | "approval_required"
  | "user_presence_unavailable"
  | "user_presence_denied"
  | "stopped"
  | "unauthorized"
  | "failed"

export type DesktopXStorageBackend =
  | "macos_keychain"
  | "windows_dpapi"
  | "linux_secret_service"
  | "unavailable"

export type DesktopXWriteApprovalMode = "always_ask" | "allow_autonomous"

export interface DesktopXLocalPolicy {
  readonly requireUserPresence: boolean
  readonly writeApprovalMode: DesktopXWriteApprovalMode
}

export interface DesktopXLocalAccount {
  readonly id: string
  readonly username: string
  readonly name: string
  readonly profileImageUrl?: string
}

export interface DesktopXLocalStatus {
  readonly connected: boolean
  readonly vaultAvailable: boolean
  readonly storageBackend: DesktopXStorageBackend
  readonly pendingAuth: boolean
  readonly userPresenceSupported: boolean
  readonly account: DesktopXLocalAccount | null
  readonly accounts?: readonly (DesktopXLocalAccount & {
    readonly policy: DesktopXLocalPolicy
  })[]
  readonly connectedAt: string | null
  readonly policy: DesktopXLocalPolicy
}

export interface DesktopXLocalDisconnect {
  readonly disconnected: true
  readonly revokedRemotely: boolean
  readonly revokeErrorCode?: string
}

export type DesktopXLocalResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: DesktopXLocalAuthErrorCode }

const VALID_CODES = new Set<string>([
  "unavailable",
  "cancelled",
  "timeout",
  "not_connected",
  "disallowed_host",
  "already_in_progress",
  "approval_required",
  "user_presence_unavailable",
  "user_presence_denied",
  "stopped",
  "unauthorized",
  "failed",
])

const VALID_BACKENDS = new Set<string>([
  "macos_keychain",
  "windows_dpapi",
  "linux_secret_service",
  "unavailable",
])

function toCode(value: unknown): DesktopXLocalAuthErrorCode {
  return typeof value === "string" && VALID_CODES.has(value)
    ? (value as DesktopXLocalAuthErrorCode)
    : "failed"
}

function sanitizeAccount(raw: unknown): DesktopXLocalAccount | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  if (
    typeof r.id !== "string" ||
    typeof r.username !== "string" ||
    typeof r.name !== "string"
  ) {
    return null
  }
  return {
    id: r.id,
    username: r.username,
    name: r.name,
    ...(typeof r.profileImageUrl === "string"
      ? { profileImageUrl: r.profileImageUrl }
      : {}),
  }
}

function sanitizePolicy(raw: unknown): DesktopXLocalPolicy {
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

function sanitizeStatus(raw: unknown): DesktopXLocalStatus | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  const storageBackend: DesktopXStorageBackend =
    typeof r.storageBackend === "string" && VALID_BACKENDS.has(r.storageBackend)
      ? (r.storageBackend as DesktopXStorageBackend)
      : "unavailable"
  return {
    connected: r.connected === true,
    vaultAvailable: r.vaultAvailable === true,
    storageBackend,
    pendingAuth: r.pendingAuth === true,
    userPresenceSupported: r.userPresenceSupported === true,
    account: sanitizeAccount(r.account),
    accounts: Array.isArray(r.accounts)
      ? r.accounts.flatMap((item) => {
          const account = sanitizeAccount(item)
          return account
            ? [{ ...account, policy: sanitizePolicy(item.policy) }]
            : []
        })
      : undefined,
    connectedAt: typeof r.connectedAt === "string" ? r.connectedAt : null,
    policy: sanitizePolicy(r.policy),
  }
}

function sanitizeDisconnect(raw: unknown): DesktopXLocalDisconnect | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  if (r.disconnected !== true) return null
  return {
    disconnected: true,
    revokedRemotely: r.revokedRemotely === true,
    ...(typeof r.revokeErrorCode === "string"
      ? { revokeErrorCode: r.revokeErrorCode }
      : {}),
  }
}

/**
 * Sanitized preload bridge for Ditto Desktop's device-only `x.com` session.
 * Never returns raw cookies (`auth_token`, `ct0`, etc.) to the renderer.
 */
export const xLocalAuthPreload = Object.freeze({
  async status(): Promise<DesktopXLocalResult<DesktopXLocalStatus>> {
    const raw = (await ipcRenderer.invoke(CHANNEL, "status")) as {
      ok?: unknown
      value?: unknown
      code?: unknown
    } | null
    if (raw?.ok === true) {
      const value = sanitizeStatus(raw.value)
      if (value) return { ok: true, value }
    }
    return { ok: false, code: toCode(raw?.code) }
  },
  async selectAccount(
    id: string
  ): Promise<DesktopXLocalResult<DesktopXLocalStatus>> {
    const raw = (await ipcRenderer.invoke(CHANNEL, "select-account", id)) as {
      ok?: unknown
      value?: unknown
      code?: unknown
    } | null
    if (raw?.ok === true) {
      const value = sanitizeStatus(raw.value)
      if (value) return { ok: true, value }
    }
    return { ok: false, code: toCode(raw?.code) }
  },
  async connect(): Promise<DesktopXLocalResult<DesktopXLocalStatus>> {
    const raw = (await ipcRenderer.invoke(CHANNEL, "connect")) as {
      ok?: unknown
      value?: unknown
      code?: unknown
    } | null
    if (raw?.ok === true) {
      const value = sanitizeStatus(raw.value)
      if (value) return { ok: true, value }
    }
    return { ok: false, code: toCode(raw?.code) }
  },
  async cancel(): Promise<DesktopXLocalResult<boolean>> {
    const raw = (await ipcRenderer.invoke(CHANNEL, "cancel")) as {
      ok?: unknown
      value?: unknown
      code?: unknown
    } | null
    if (raw?.ok === true && typeof raw.value === "boolean") {
      return { ok: true, value: raw.value }
    }
    return { ok: false, code: toCode(raw?.code) }
  },
  async disconnect(
    accountId?: string
  ): Promise<DesktopXLocalResult<DesktopXLocalDisconnect>> {
    const raw = (await ipcRenderer.invoke(
      CHANNEL,
      "disconnect",
      accountId
    )) as {
      ok?: unknown
      value?: unknown
      code?: unknown
    } | null
    if (raw?.ok === true) {
      const value = sanitizeDisconnect(raw.value)
      if (value) return { ok: true, value }
    }
    return { ok: false, code: toCode(raw?.code) }
  },
  async updatePolicy(patch: {
    accountId?: string
    requireUserPresence?: boolean
    writeApprovalMode?: DesktopXWriteApprovalMode
  }): Promise<DesktopXLocalResult<DesktopXLocalStatus>> {
    const raw = (await ipcRenderer.invoke(CHANNEL, "update-policy", patch)) as {
      ok?: unknown
      value?: unknown
      code?: unknown
    } | null
    if (raw?.ok === true) {
      const value = sanitizeStatus(raw.value)
      if (value) return { ok: true, value }
    }
    return { ok: false, code: toCode(raw?.code) }
  },
})
