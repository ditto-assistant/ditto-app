import { ipcRenderer } from "electron"

// Channel name is intentionally repeated here: preload must not import main code.
const CHANNEL = "desktop:x-local-auth"

export type DesktopXLocalAuthErrorCode =
  | "unavailable"
  | "missing_client_id"
  | "cancelled"
  | "timeout"
  | "access_denied"
  | "state_mismatch"
  | "token_exchange_failed"
  | "profile_fetch_failed"
  | "not_connected"
  | "refresh_failed"
  | "disallowed_host"
  | "already_in_progress"
  | "stopped"
  | "failed"

export type DesktopXStorageBackend =
  | "macos_keychain"
  | "windows_dpapi"
  | "linux_secret_service"
  | "unavailable"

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
  readonly clientConfigured: boolean
  readonly account: DesktopXLocalAccount | null
  readonly scopes: readonly string[]
  readonly connectedAt: string | null
  readonly expiresAtMs: number | null
  readonly canRefresh: boolean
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
  "missing_client_id",
  "cancelled",
  "timeout",
  "access_denied",
  "state_mismatch",
  "token_exchange_failed",
  "profile_fetch_failed",
  "not_connected",
  "refresh_failed",
  "disallowed_host",
  "already_in_progress",
  "stopped",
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
    clientConfigured: r.clientConfigured === true,
    account: sanitizeAccount(r.account),
    scopes: Array.isArray(r.scopes)
      ? r.scopes.filter((s): s is string => typeof s === "string")
      : [],
    connectedAt: typeof r.connectedAt === "string" ? r.connectedAt : null,
    expiresAtMs:
      typeof r.expiresAtMs === "number" && Number.isFinite(r.expiresAtMs)
        ? r.expiresAtMs
        : null,
    canRefresh: r.canRefresh === true,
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
 * Sanitized preload bridge for device-only X OAuth 2.0 PKCE.
 * Never returns raw access/refresh tokens to the renderer process.
 */
export const xLocalAuthPreload = Object.freeze({
  async status(options?: {
    clientId?: string
  }): Promise<DesktopXLocalResult<DesktopXLocalStatus>> {
    const raw = (await ipcRenderer.invoke(CHANNEL, "status", options)) as {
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
  async connect(options?: {
    clientId?: string
    scopes?: readonly string[]
  }): Promise<DesktopXLocalResult<DesktopXLocalStatus>> {
    const raw = (await ipcRenderer.invoke(CHANNEL, "connect", options)) as {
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
  async disconnect(options?: {
    clientId?: string
  }): Promise<DesktopXLocalResult<DesktopXLocalDisconnect>> {
    const raw = (await ipcRenderer.invoke(CHANNEL, "disconnect", options)) as {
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
})
