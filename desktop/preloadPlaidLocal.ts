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
  configureByoCredentials: (options: {
    flagEnabled: boolean
    clientId: string
    secret: string
  }) =>
    ipcRenderer.invoke("desktop:plaid-local:configure-byo", {
      flagEnabled: options.flagEnabled === true,
      clientId: options.clientId,
      secret: options.secret,
    }),
  connect: (options: {
    flagEnabled: boolean
    environment?: "sandbox" | "production"
    byoCredentials?: { clientId: string; secret: string }
  }) =>
    ipcRenderer.invoke("desktop:plaid-local:connect", {
      flagEnabled: options.flagEnabled === true,
      environment:
        options.environment === "production" ? "production" : "sandbox",
      ...(options.byoCredentials
        ? {
            byoCredentials: {
              clientId: options.byoCredentials.clientId,
              secret: options.byoCredentials.secret,
            },
          }
        : {}),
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
      limit:
        typeof options.limit === "number" &&
        Number.isFinite(options.limit) &&
        options.limit > 0
          ? Math.min(Math.floor(options.limit), 500)
          : undefined,
      days:
        typeof options.days === "number" &&
        Number.isFinite(options.days) &&
        options.days > 0
          ? Math.min(options.days, 3650)
          : undefined,
      search: options.search,
      includePending: options.includePending,
    }),
  disconnect: (options: { flagEnabled: boolean }) =>
    ipcRenderer.invoke("desktop:plaid-local:disconnect", {
      flagEnabled: options.flagEnabled === true,
    }),
}
