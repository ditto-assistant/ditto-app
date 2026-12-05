import { ipcRenderer } from "electron"

/**
 * Preload bridge for local-first Plaid financial data.
 *
 * Preload must not import main-process modules. No Plaid access_token,
 * item_id, or DEK ever crosses this IPC boundary.
 */
export const plaidLocalPreload = {
  status: (options: { flagEnabled: boolean }) =>
    ipcRenderer.invoke("desktop:plaid-local:status", {
      flagEnabled: options.flagEnabled === true,
    }),
  connect: (options: {
    flagEnabled: boolean
    environment?: "sandbox" | "production"
  }) =>
    ipcRenderer.invoke("desktop:plaid-local:connect", {
      flagEnabled: options.flagEnabled === true,
      environment:
        options.environment === "production" ? "production" : "sandbox",
    }),
  sync: (options: { flagEnabled: boolean; connectionId?: string }) =>
    ipcRenderer.invoke("desktop:plaid-local:sync", {
      flagEnabled: options.flagEnabled === true,
      connectionId: options.connectionId,
    }),
  query: (options: {
    flagEnabled: boolean
    accountId?: string
    limit?: number
    days?: number
    search?: string
    includePending?: boolean
  }) =>
    ipcRenderer.invoke("desktop:plaid-local:query", {
      flagEnabled: options.flagEnabled === true,
      accountId: options.accountId,
      limit: options.limit,
      days: options.days,
      search: options.search,
      includePending: options.includePending,
    }),
  disconnect: (options: { flagEnabled: boolean }) =>
    ipcRenderer.invoke("desktop:plaid-local:disconnect", {
      flagEnabled: options.flagEnabled === true,
    }),
}
