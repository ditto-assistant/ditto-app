/**
 * Electron main-process service & IPC registration for Ditto Desktop local
 * coding-agent trace discovery, encrypted local indexing, and zero-knowledge
 * chunked cloud backup (DITTO-3929).
 *
 * Security invariants:
 * - Strictly gated by `desktop_agent_trace_backup` (OFF by default). When
 *   `flagEnabled !== true`, discovery, indexing, search, and backup fail closed
 *   with `flag_disabled` and touch zero files or network endpoints.
 * - Teardown (`wipeLocal`, `clearForSignOut`, `shutdown`) remains available
 *   even if the flag is turned off.
 * - Raw BRK / index DEK keys never cross IPC.
 */
import { homedir } from "node:os"
import { join } from "node:path"
import { app, ipcMain, safeStorage } from "electron"
import type { IpcMainInvokeEvent } from "electron"
import type { SecretCipher } from "../localWallet"
import {
  AgentTraceAdapterRegistry,
  createDefaultAdapterRegistry,
} from "./adapters"
import {
  AgentTraceBackupEngine,
  type BackupRunSummary,
  HttpAgentTraceBackupTransport,
  type LocalIndexRunSummary,
} from "./backupClient"
import {
  type AgentTraceIndexStats,
  AgentTraceLocalIndex,
  type IndexedTraceRecord,
} from "./localIndex"
import { AGENT_TRACE_LOCAL_DIR, AgentTraceVault } from "./vault"

export type AgentTraceBackupErrorCode =
  | "flag_disabled"
  | "unavailable"
  | "invalid_input"
  | "untrusted_sender"
  | "shutting_down"
  | "failed"

/**
 * Validates that an API base URL belongs strictly to Ditto's HTTPS origins
 * (`https://heyditto.ai` or `https://*.heyditto.ai`) with no embedded
 * credentials, preventing bearer-token exfiltration to attacker origins.
 */
export function validateTrustedDittoApiBase(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    return null
  }
  if (parsed.protocol !== "https:") return null
  if (parsed.username || parsed.password) return null
  const host = parsed.hostname.toLowerCase()
  if (host !== "heyditto.ai" && !host.endsWith(".heyditto.ai")) {
    return null
  }
  return parsed.origin
}

export type AgentTraceBackupResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly code: AgentTraceBackupErrorCode }

export interface AgentTraceBackupStatus {
  readonly keychainAvailable: boolean
  readonly hasVault: boolean
  readonly adapters: ReadonlyArray<{
    readonly id: string
    readonly displayName: string
  }>
  readonly indexStats: AgentTraceIndexStats | null
}

export interface RegisterAgentTraceBackupOptions {
  readonly trustedSender: (event: IpcMainInvokeEvent) => boolean
  readonly isQuitting: () => boolean
  readonly logError: (message: string, error?: unknown) => void
  readonly userDataDir?: string
  readonly homeDir?: string
  readonly cipher?: SecretCipher
  readonly registry?: AgentTraceAdapterRegistry
}

export interface AgentTraceBackupHandle {
  clearForSignOut(): Promise<void>
  shutdown(): void
}

export function registerAgentTraceBackup(
  options: RegisterAgentTraceBackupOptions
): AgentTraceBackupHandle {
  const baseDir = options.userDataDir ?? app.getPath("userData")
  const home = options.homeDir ?? homedir()
  const cipher: SecretCipher = options.cipher ?? safeStorage
  const registry = options.registry ?? createDefaultAdapterRegistry()
  const vault = new AgentTraceVault(baseDir, cipher)
  const engine = new AgentTraceBackupEngine(registry)

  let openIndex: AgentTraceLocalIndex | null = null

  const getIndex = (): AgentTraceLocalIndex => {
    if (openIndex) return openIndex
    const keys = vault.ensureKeys()
    openIndex = new AgentTraceLocalIndex(
      join(baseDir, AGENT_TRACE_LOCAL_DIR),
      keys.localIndexDek
    )
    return openIndex
  }

  const closeIndex = (): void => {
    if (!openIndex) return
    try {
      openIndex.close()
    } finally {
      openIndex = null
    }
  }

  const guardSenderAndLifecycle = (
    event: IpcMainInvokeEvent
  ): AgentTraceBackupErrorCode | null => {
    if (!options.trustedSender(event)) {
      return "untrusted_sender"
    }
    if (options.isQuitting()) {
      return "shutting_down"
    }
    return null
  }

  const guard = (
    event: IpcMainInvokeEvent,
    flagEnabled: unknown
  ): AgentTraceBackupErrorCode | null => {
    const lifecycleErr = guardSenderAndLifecycle(event)
    if (lifecycleErr) return lifecycleErr
    if (flagEnabled !== true) {
      return "flag_disabled"
    }
    if (!vault.isAvailable()) {
      return "unavailable"
    }
    return null
  }

  const wipeLocalState = (): void => {
    if (openIndex) {
      openIndex.destroyAll()
      openIndex = null
    } else if (vault.hasVault() && vault.isAvailable()) {
      const keys = vault.ensureKeys()
      const idx = new AgentTraceLocalIndex(
        join(baseDir, AGENT_TRACE_LOCAL_DIR),
        keys.localIndexDek
      )
      idx.destroyAll()
    }
    vault.destroyAll()
  }

  ipcMain.handle(
    "desktop:agent-trace-backup:status",
    async (
      event,
      payload?: { flagEnabled?: boolean }
    ): Promise<AgentTraceBackupResult<AgentTraceBackupStatus>> => {
      const blocked = guard(event, payload?.flagEnabled)
      if (blocked) return { ok: false, code: blocked }
      try {
        const hasVault = vault.hasVault()
        const indexStats = hasVault ? getIndex().getStats() : null
        return {
          ok: true,
          value: {
            keychainAvailable: vault.isAvailable(),
            hasVault,
            adapters: registry.list().map((a) => ({
              id: a.id,
              displayName: a.displayName,
            })),
            indexStats,
          },
        }
      } catch (error) {
        options.logError("Failed to read agent trace backup status", error)
        return { ok: false, code: "failed" }
      }
    }
  )

  ipcMain.handle(
    "desktop:agent-trace-backup:discover-and-index",
    async (
      event,
      payload?: {
        flagEnabled?: boolean
        enabledAdapters?: readonly string[]
      }
    ): Promise<AgentTraceBackupResult<LocalIndexRunSummary>> => {
      const blocked = guard(event, payload?.flagEnabled)
      if (blocked) return { ok: false, code: blocked }
      try {
        const summary = await engine.indexLocal({
          discovery: { homeDir: home, platform: process.platform },
          index: getIndex(),
          enabledAdapters: payload?.enabledAdapters,
        })
        return { ok: true, value: summary }
      } catch (error) {
        options.logError("Failed to discover and index agent traces", error)
        return { ok: false, code: "failed" }
      }
    }
  )

  ipcMain.handle(
    "desktop:agent-trace-backup:search",
    async (
      event,
      payload?: {
        flagEnabled?: boolean
        query?: string
        adapterId?: string
        limit?: number
      }
    ): Promise<AgentTraceBackupResult<readonly IndexedTraceRecord[]>> => {
      const blocked = guard(event, payload?.flagEnabled)
      if (blocked) return { ok: false, code: blocked }
      try {
        const records = getIndex().search({
          query: typeof payload?.query === "string" ? payload.query : undefined,
          adapterId:
            typeof payload?.adapterId === "string"
              ? payload.adapterId
              : undefined,
          limit: typeof payload?.limit === "number" ? payload.limit : 50,
        })
        return { ok: true, value: records }
      } catch (error) {
        options.logError("Failed to search local agent trace index", error)
        return { ok: false, code: "failed" }
      }
    }
  )

  ipcMain.handle(
    "desktop:agent-trace-backup:backup-now",
    async (
      event,
      payload?: {
        flagEnabled?: boolean
        userId?: string
        apiBase?: string
        authToken?: string
        enabledAdapters?: readonly string[]
        scrubSecretsBeforeBackup?: boolean
      }
    ): Promise<AgentTraceBackupResult<BackupRunSummary>> => {
      const blocked = guard(event, payload?.flagEnabled)
      if (blocked) return { ok: false, code: blocked }
      const trustedApiBase = validateTrustedDittoApiBase(payload?.apiBase)
      if (
        typeof payload?.userId !== "string" ||
        !payload.userId.trim() ||
        !trustedApiBase ||
        typeof payload?.authToken !== "string" ||
        !payload.authToken.trim()
      ) {
        return { ok: false, code: "invalid_input" }
      }
      try {
        const keys = vault.ensureKeys()
        const transport = new HttpAgentTraceBackupTransport(
          trustedApiBase,
          async () => payload.authToken as string
        )
        const summary = await engine.backupNow({
          userId: payload.userId.trim(),
          deviceId: keys.deviceId,
          backupRootKey: keys.backupRootKey,
          discovery: { homeDir: home, platform: process.platform },
          transport,
          enabledAdapters: payload.enabledAdapters,
          scrubSecretsBeforeBackup: payload.scrubSecretsBeforeBackup === true,
        })
        return { ok: true, value: summary }
      } catch (error) {
        options.logError("Failed to run encrypted agent trace backup", error)
        return { ok: false, code: "failed" }
      }
    }
  )

  ipcMain.handle(
    "desktop:agent-trace-backup:wipe-local",
    async (event): Promise<AgentTraceBackupResult<{ wiped: true }>> => {
      const lifecycleErr = guardSenderAndLifecycle(event)
      if (lifecycleErr) return { ok: false, code: lifecycleErr }
      try {
        wipeLocalState()
        return { ok: true, value: { wiped: true } }
      } catch (error) {
        options.logError("Failed to wipe local agent trace backup state", error)
        return { ok: false, code: "failed" }
      }
    }
  )

  return {
    async clearForSignOut() {
      wipeLocalState()
    },
    shutdown() {
      closeIndex()
    },
  }
}
