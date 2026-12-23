import { ipcRenderer } from "electron"

/**
 * Preload bridge for Ditto Desktop local coding-agent trace discovery,
 * encrypted local indexing, and zero-knowledge chunked backup (DITTO-3929).
 *
 * Preload must not import main-process modules. No Backup Root Key (BRK) or
 * local index DEK ever crosses this IPC boundary.
 */
export const agentTraceBackupPreload = {
  status: (options: { flagEnabled: boolean }) =>
    ipcRenderer.invoke("desktop:agent-trace-backup:status", {
      flagEnabled: options.flagEnabled === true,
    }),
  discoverAndIndex: (options: {
    flagEnabled: boolean
    enabledAdapters?: readonly string[]
  }) =>
    ipcRenderer.invoke("desktop:agent-trace-backup:discover-and-index", {
      flagEnabled: options.flagEnabled === true,
      enabledAdapters: options.enabledAdapters,
    }),
  search: (options: {
    flagEnabled: boolean
    query?: string
    adapterId?: string
    limit?: number
  }) =>
    ipcRenderer.invoke("desktop:agent-trace-backup:search", {
      flagEnabled: options.flagEnabled === true,
      query: options.query,
      adapterId: options.adapterId,
      limit:
        typeof options.limit === "number" &&
        Number.isFinite(options.limit) &&
        options.limit > 0
          ? Math.min(Math.floor(options.limit), 200)
          : undefined,
    }),
  backupNow: (options: {
    flagEnabled: boolean
    userId: string
    apiBase: string
    authToken: string
    enabledAdapters?: readonly string[]
    scrubSecretsBeforeBackup?: boolean
  }) =>
    ipcRenderer.invoke("desktop:agent-trace-backup:backup-now", {
      flagEnabled: options.flagEnabled === true,
      userId: options.userId,
      apiBase: options.apiBase,
      authToken: options.authToken,
      enabledAdapters: options.enabledAdapters,
      scrubSecretsBeforeBackup: options.scrubSecretsBeforeBackup === true,
    }),
  wipeLocal: () => ipcRenderer.invoke("desktop:agent-trace-backup:wipe-local"),
}
