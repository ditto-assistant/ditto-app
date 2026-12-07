/**
 * Renderer client & read-only on-device agent tool adapter for local-first
 * Plaid financial data.
 *
 * Security invariants:
 * - Strictly gated by `plaid_local_first` (OFF by default). When `flagEnabled`
 *   is false, every method immediately returns `flag_disabled` without calling
 *   IPC, reading storage, or making any network request.
 * - Fails closed on web browsers (`unsupported_web`): never stores tokens or
 *   transactions in `localStorage`, `sessionStorage`, IndexedDB, or Ditto
 *   cloud.
 * - Never sends Plaid tokens, item IDs, bank names, account numbers, balances,
 *   or transactions to Ditto cloud.
 */

export type PlaidLocalStorageBackend =
  | "macos_keychain"
  | "windows_dpapi"
  | "linux_secret_service"
  | "ios_keychain"
  | "android_keystore"
  | "unavailable"

export type PlaidLocalErrorCode =
  | "flag_disabled"
  | "unsupported_web"
  | "unavailable"
  | "not_connected"
  | "server_relay_not_enabled"
  | "disallowed_host"
  | "cancelled"
  | "timeout"
  | "invalid_callback"
  | "link_failed"
  | "exchange_failed"
  | "sync_failed"
  | "item_login_required"
  | "disconnect_failed"

export interface PlaidLocalConnectionSummary {
  readonly connectionId: string
  readonly environment: "sandbox" | "production"
  readonly connectedAt: string
  readonly hasLabel: boolean
}

export interface PlaidLocalStatus {
  readonly connected: boolean
  readonly keychainAvailable: boolean
  readonly storageBackend: PlaidLocalStorageBackend
  readonly hasByoCredentials: boolean
  readonly serverRelayApproved: boolean
  readonly connections: readonly PlaidLocalConnectionSummary[]
  readonly cachedAccountCount: number
  readonly cachedTransactionCount: number
  readonly lastSyncedAt: string | null
  readonly lastSyncAttemptAt: string | null
  readonly lastSyncErrorCode: string | null
  readonly readOnly: true
  readonly dataLocality: "device_only"
}

export interface PlaidLocalAccount {
  readonly accountId: string
  readonly connectionId: string
  readonly name: string
  readonly officialName: string | null
  readonly mask: string | null
  readonly type: string
  readonly subtype: string | null
  readonly balances: {
    readonly available: number | null
    readonly current: number | null
    readonly limit: number | null
    readonly isoCurrencyCode: string | null
  }
  readonly updatedAt: string
}

export interface PlaidLocalTransaction {
  readonly transactionId: string
  readonly connectionId: string
  readonly accountId: string
  readonly date: string
  readonly amount: number
  readonly isoCurrencyCode: string | null
  readonly name: string
  readonly merchantName: string | null
  readonly category: readonly string[]
  readonly pending: boolean
  readonly updatedAt: string
}

export interface PlaidLocalQueryOptions {
  readonly accountId?: string
  readonly limit?: number
  readonly days?: number
  readonly search?: string
  readonly includePending?: boolean
}

export interface PlaidLocalQueryResult {
  readonly dataLocality: "device_only"
  readonly readOnly: true
  readonly zdrRequired: true
  readonly accounts: readonly PlaidLocalAccount[]
  readonly transactions: readonly PlaidLocalTransaction[]
  readonly totalCachedAccounts: number
  readonly totalCachedTransactions: number
  readonly lastSyncedAt: string | null
  readonly lastSyncErrorCode: string | null
}

export interface PlaidLocalSyncSuccess {
  readonly synced: true
  readonly addedCount: number
  readonly modifiedCount: number
  readonly removedCount: number
  readonly accountCount: number
  readonly transactionCount: number
  readonly hasMore: boolean
  readonly lastSyncedAt: string
}

export type PlaidLocalSyncResult =
  | { readonly ok: true; readonly value: PlaidLocalSyncSuccess }
  | {
      readonly ok: false
      readonly code: PlaidLocalErrorCode
      readonly cachePreserved: boolean
      readonly cachedAccountCount: number
      readonly cachedTransactionCount: number
      readonly lastSyncedAt: string | null
    }

export interface PlaidLocalDisconnectOutcome {
  readonly disconnected: true
  readonly revokedRemotely: boolean
  readonly localSecretsDeleted: true
  readonly localCacheDeleted: true
}

export type PlaidLocalResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly code: PlaidLocalErrorCode }

export const PLAID_LOCAL_AGENT_TOOL_DEFINITION = {
  name: "plaid_local_accounts_and_transactions",
  readOnly: true,
  dataLocality: "device_only",
  zdrRequired: true,
  description:
    "Read-only on-device lookup of cached bank accounts, balances, and recent transactions from the user's encrypted local Plaid store. Never performs payments, transfers, or cloud writes.",
} as const

export function describePlaidStorageBackend(
  backend: PlaidLocalStorageBackend
): string {
  switch (backend) {
    case "macos_keychain":
      return "macOS Keychain + AES-256-GCM local SQLite"
    case "windows_dpapi":
      return "Windows DPAPI + AES-256-GCM local SQLite"
    case "linux_secret_service":
      return "Linux Secret Service + AES-256-GCM local SQLite"
    case "ios_keychain":
      return "iOS Keychain (ThisDeviceOnly) + encrypted local store"
    case "android_keystore":
      return "Android Keystore + encrypted local store"
    default:
      return "Unavailable on this device"
  }
}

export const PLAID_LOCAL_READ_ONLY_CAPABILITIES = [
  "Read account names, last-4 masks, and balances from your local encrypted cache",
  "Read recent transaction history stored strictly on this device",
  "Keeps tokens in your OS keychain and cached transactions in AES-256-GCM local SQLite",
  "Never initiates payments, transfers, ACH pulls, or money movement",
] as const

function getDesktopPlaidBridge() {
  if (typeof window === "undefined") return undefined
  return window.dittoDesktop?.plaidLocal
}

export const plaidLocalClient = {
  async hasLocalData(): Promise<boolean> {
    const bridge = getDesktopPlaidBridge()
    if (!bridge?.hasLocalData) return false
    try {
      const res = await bridge.hasLocalData()
      return res.ok && res.hasLocalData
    } catch {
      return false
    }
  },

  async status(options: {
    readonly flagEnabled: boolean
  }): Promise<PlaidLocalResult<PlaidLocalStatus>> {
    if (!options.flagEnabled) {
      return { ok: false, code: "flag_disabled" }
    }
    const bridge = getDesktopPlaidBridge()
    if (!bridge) {
      return { ok: false, code: "unsupported_web" }
    }
    return bridge.status({ flagEnabled: true })
  },

  async configureByoCredentials(options: {
    readonly flagEnabled: boolean
    readonly clientId: string
    readonly secret: string
  }): Promise<PlaidLocalResult<{ configured: true }>> {
    if (!options.flagEnabled) {
      return { ok: false, code: "flag_disabled" }
    }
    const bridge = getDesktopPlaidBridge()
    if (!bridge) {
      return { ok: false, code: "unsupported_web" }
    }
    return bridge.configureByoCredentials({
      flagEnabled: true,
      clientId: options.clientId,
      secret: options.secret,
    })
  },

  async connect(options: {
    readonly flagEnabled: boolean
    readonly environment?: "sandbox" | "production"
    readonly byoCredentials?: {
      readonly clientId: string
      readonly secret: string
    }
  }): Promise<PlaidLocalResult<PlaidLocalStatus>> {
    if (!options.flagEnabled) {
      return { ok: false, code: "flag_disabled" }
    }
    const bridge = getDesktopPlaidBridge()
    if (!bridge) {
      return { ok: false, code: "unsupported_web" }
    }
    return bridge.connect({
      flagEnabled: true,
      environment: options.environment ?? "sandbox",
      ...(options.byoCredentials
        ? {
            byoCredentials: {
              clientId: options.byoCredentials.clientId,
              secret: options.byoCredentials.secret,
            },
          }
        : {}),
    })
  },

  async sync(options: {
    readonly flagEnabled: boolean
    readonly connectionId?: string
  }): Promise<PlaidLocalSyncResult> {
    if (!options.flagEnabled) {
      return {
        ok: false,
        code: "flag_disabled",
        cachePreserved: true,
        cachedAccountCount: 0,
        cachedTransactionCount: 0,
        lastSyncedAt: null,
      }
    }
    const bridge = getDesktopPlaidBridge()
    if (!bridge) {
      return {
        ok: false,
        code: "unsupported_web",
        cachePreserved: true,
        cachedAccountCount: 0,
        cachedTransactionCount: 0,
        lastSyncedAt: null,
      }
    }
    return bridge.sync({
      flagEnabled: true,
      connectionId: options.connectionId,
    })
  },

  /**
   * Read-only on-device agent tool entry point (`plaid_local_accounts_and_transactions`).
   */
  async queryAccountsAndRecentTransactions(options: {
    readonly flagEnabled: boolean
    readonly query?: PlaidLocalQueryOptions
  }): Promise<PlaidLocalResult<PlaidLocalQueryResult>> {
    if (!options.flagEnabled) {
      return { ok: false, code: "flag_disabled" }
    }
    const bridge = getDesktopPlaidBridge()
    if (!bridge) {
      return { ok: false, code: "unsupported_web" }
    }
    return bridge.query({
      flagEnabled: true,
      ...options.query,
    })
  },

  /**
   * Teardown ignores `flagEnabled` so a previously connected user can always
   * revoke their Plaid Item and delete local secrets/cache even if the flag
   * was later disabled.
   */
  async disconnect(): Promise<PlaidLocalResult<PlaidLocalDisconnectOutcome>> {
    const bridge = getDesktopPlaidBridge()
    if (!bridge) {
      return { ok: false, code: "unsupported_web" }
    }
    return bridge.disconnect()
  },
}
