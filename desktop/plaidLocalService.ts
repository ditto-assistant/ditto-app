/**
 * Device-local Plaid financial data service (Desktop main process).
 *
 * Security invariants:
 * - Connect, sync, and query are UI-gated behind `plaid_local_first` (OFF by
 *   default; `flagEnabled` from the renderer is a UI gate, not an independent
 *   main-process trust boundary). Teardown (`disconnect`, `hasLocalData`,
 *   `clearForSignOut`) always remains available even if the flag is turned off
 *   so an existing connection can always be revoked and wiped.
 * - Read-only financial scope ONLY (`products: ["transactions"]`). Never
 *   requests `auth` (no account/routing numbers), `transfer`, or
 *   `payment_initiation`.
 * - Strict HTTPS host allowlist: direct calls may ONLY target
 *   `https://sandbox.plaid.com` or `https://production.plaid.com`. No Plaid
 *   `access_token`, `item_id`, or account number is ever sent to Ditto cloud
 *   (until/unless the separate approval-gated stateless relay is explicitly
 *   enabled) or logged.
 * - Tokens & DEK stay in OS Keychain (`PlaidLocalVault`); accounts &
 *   transactions stay in AES-256-GCM encrypted local SQLite
 *   (`PlaidLocalStore`). Raw tokens NEVER cross Electron IPC.
 * - Sync failure safety: if `/transactions/sync` or `/accounts/get` fails on
 *   any page, the prior encrypted local cache and cursor stay 100% intact and
 *   the result explicitly reports `cachePreserved: true` and a non-sensitive
 *   error code.
 * - One-tap disconnect: immediately aborts in-flight work, calls Plaid
 *   `POST /item/remove` to revoke the Item, and unconditionally deletes all
 *   local vault secrets and encrypted SQLite files.
 */
import { randomBytes, timingSafeEqual } from "node:crypto"
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http"
import { join } from "node:path"
import { app, ipcMain, safeStorage } from "electron"
import type { IpcMainInvokeEvent } from "electron"
import type { SecretCipher } from "./localWallet"
import {
  type PlaidCachedAccount,
  type PlaidCachedTransaction,
  type PlaidLocalQueryOptions,
  type PlaidLocalQueryResult,
  PlaidLocalStore,
} from "./plaidLocalStore"
import {
  PLAID_LOCAL_DIR,
  type PlaidByoCredentials,
  type PlaidEnvironment,
  PlaidLocalVault,
  type PlaidPublicConnectionSummary,
  type PlaidSealedConnection,
  type PlaidStorageBackend,
} from "./plaidLocalVault"

export const PLAID_API_VERSION = "2020-09-14"
export const PLAID_READ_ONLY_PRODUCTS = ["transactions"] as const
export const PLAID_LOCAL_TOOL_NAME = "plaid_local_accounts_and_transactions"

export const PLAID_ENVIRONMENT_HOSTS: Record<PlaidEnvironment, string> = {
  sandbox: "sandbox.plaid.com",
  production: "production.plaid.com",
}

const ALLOWED_PLAID_HOSTS = new Set<string>(
  Object.values(PLAID_ENVIRONMENT_HOSTS)
)

const MAX_SYNC_PAGES = 25
const DEFAULT_LINK_TIMEOUT_MS = 5 * 60 * 1000
const DEFAULT_SIGN_OUT_REVOKE_TIMEOUT_MS = 3_000

export type PlaidLocalErrorCode =
  | "flag_disabled"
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

export interface PlaidLocalStatus {
  readonly connected: boolean
  readonly keychainAvailable: boolean
  readonly storageBackend: PlaidStorageBackend
  readonly hasByoCredentials: boolean
  readonly serverRelayApproved: boolean
  readonly connections: readonly PlaidPublicConnectionSummary[]
  readonly cachedAccountCount: number
  readonly cachedTransactionCount: number
  readonly lastSyncedAt: string | null
  readonly lastSyncAttemptAt: string | null
  readonly lastSyncErrorCode: string | null
  readonly readOnly: true
  readonly dataLocality: "device_only"
}

export interface PlaidSyncSuccess {
  readonly synced: true
  readonly addedCount: number
  readonly modifiedCount: number
  readonly removedCount: number
  readonly accountCount: number
  readonly transactionCount: number
  readonly hasMore: boolean
  readonly lastSyncedAt: string
}

export interface PlaidSyncFailure {
  readonly ok: false
  readonly code: PlaidLocalErrorCode
  readonly cachePreserved: boolean
  readonly cachedAccountCount: number
  readonly cachedTransactionCount: number
  readonly lastSyncedAt: string | null
}

export interface PlaidDisconnectOutcome {
  readonly disconnected: true
  readonly revokedRemotely: boolean
  readonly localSecretsDeleted: true
  readonly localCacheDeleted: true
}

export type PlaidLocalResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly code: PlaidLocalErrorCode }

export type PlaidSyncResult =
  | { readonly ok: true; readonly value: PlaidSyncSuccess }
  | PlaidSyncFailure

/**
 * Pure HTTPS allowlist guard. Refuses non-HTTPS, embedded credentials, or any
 * host outside Plaid's official API domains.
 */
export function assertAllowedPlaidApiUrl(rawUrl: string): URL {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw new PlaidServiceError("disallowed_host")
  }
  if (
    parsed.protocol !== "https:" ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    !ALLOWED_PLAID_HOSTS.has(parsed.hostname.toLowerCase())
  ) {
    throw new PlaidServiceError("disallowed_host")
  }
  return parsed
}

/**
 * Strips any potential Plaid token, item_id, or digit runs from error strings
 * so logs never contain financial identifiers or secrets.
 */
export function redactPlaidLogText(input: unknown): string {
  const raw =
    input instanceof Error ? `${input.name}: ${input.message}` : String(input)
  return raw
    .replace(
      /(access|public|link)-(sandbox|development|production)-[A-Za-z0-9-]+/gi,
      "[REDACTED_PLAID_TOKEN]"
    )
    .replace(/\b\d{6,}\b/g, "[REDACTED_NUMBER]")
}

class PlaidServiceError extends Error {
  constructor(readonly code: PlaidLocalErrorCode) {
    super(code)
    this.name = "PlaidServiceError"
  }
}

export interface PlaidLinkLaunchResult {
  readonly publicToken: string
  readonly institutionLabel?: string
}

export type PlaidFetchLike = (
  input: string | URL | Request,
  init?: RequestInit
) => Promise<Response>

export interface PlaidLocalServiceOptions {
  readonly dir: string
  readonly cipher: SecretCipher
  readonly platform?: NodeJS.Platform
  readonly fetchImpl?: PlaidFetchLike
  readonly openExternal?: (url: string) => Promise<void>
  readonly linkLauncher?: (params: {
    readonly linkToken: string
    readonly hostedLinkUrl?: string
    readonly signal: AbortSignal
  }) => Promise<PlaidLinkLaunchResult>
  readonly linkTimeoutMs?: number
  readonly signOutRevokeTimeoutMs?: number
  readonly logError?: (message: string, detail?: string) => void
  readonly now?: () => number
}

interface PlaidApiAccountRaw {
  account_id?: string
  name?: string
  official_name?: string | null
  mask?: string | null
  type?: string
  subtype?: string | null
  balances?: {
    available?: number | null
    current?: number | null
    limit?: number | null
    iso_currency_code?: string | null
  }
}

interface PlaidApiTransactionRaw {
  transaction_id?: string
  account_id?: string
  date?: string
  amount?: number
  iso_currency_code?: string | null
  name?: string
  merchant_name?: string | null
  personal_finance_category?: {
    primary?: string
    detailed?: string
  } | null
  category?: string[] | null
  pending?: boolean
}

function mapPlaidAccount(
  raw: PlaidApiAccountRaw,
  connectionId: string,
  updatedAt: string
): PlaidCachedAccount | null {
  if (!raw.account_id || !raw.name || !raw.type) return null
  return {
    accountId: raw.account_id,
    connectionId,
    name: raw.name,
    officialName: raw.official_name ?? null,
    mask: raw.mask ?? null,
    type: raw.type,
    subtype: raw.subtype ?? null,
    balances: {
      available:
        typeof raw.balances?.available === "number"
          ? raw.balances.available
          : null,
      current:
        typeof raw.balances?.current === "number" ? raw.balances.current : null,
      limit:
        typeof raw.balances?.limit === "number" ? raw.balances.limit : null,
      isoCurrencyCode: raw.balances?.iso_currency_code ?? null,
    },
    updatedAt,
  }
}

function mapPlaidTransaction(
  raw: PlaidApiTransactionRaw,
  connectionId: string,
  updatedAt: string
): PlaidCachedTransaction | null {
  if (
    !raw.transaction_id ||
    !raw.account_id ||
    !raw.date ||
    typeof raw.amount !== "number" ||
    !raw.name
  ) {
    return null
  }
  const categories: string[] = []
  if (raw.personal_finance_category?.primary) {
    categories.push(raw.personal_finance_category.primary)
  }
  if (
    raw.personal_finance_category?.detailed &&
    raw.personal_finance_category.detailed !==
      raw.personal_finance_category.primary
  ) {
    categories.push(raw.personal_finance_category.detailed)
  }
  if (categories.length === 0 && Array.isArray(raw.category)) {
    for (const entry of raw.category) {
      if (typeof entry === "string" && entry.length > 0) categories.push(entry)
    }
  }
  return {
    transactionId: raw.transaction_id,
    connectionId,
    accountId: raw.account_id,
    date: raw.date,
    amount: raw.amount,
    isoCurrencyCode: raw.iso_currency_code ?? null,
    name: raw.name,
    merchantName: raw.merchant_name ?? null,
    category: categories,
    pending: Boolean(raw.pending),
    updatedAt,
  }
}

function safeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8")
  const bufB = Buffer.from(b, "utf8")
  if (bufA.length !== bufB.length) return false
  return timingSafeEqual(bufA, bufB)
}

export class PlaidLocalService {
  readonly vault: PlaidLocalVault
  readonly store: PlaidLocalStore
  private readonly fetchImpl: PlaidFetchLike
  private readonly openExternal?: (url: string) => Promise<void>
  private readonly linkLauncher?: PlaidLocalServiceOptions["linkLauncher"]
  private readonly linkTimeoutMs: number
  private readonly signOutRevokeTimeoutMs: number
  private readonly logError?: (message: string, detail?: string) => void
  private readonly now: () => number
  private readonly inFlight = new Set<AbortController>()
  private revocationGeneration = 0

  constructor(options: PlaidLocalServiceOptions) {
    this.vault = new PlaidLocalVault(
      options.dir,
      options.cipher,
      options.platform
    )
    this.store = new PlaidLocalStore(options.dir, () =>
      this.vault.getOrCreateDataEncryptionKey()
    )
    this.fetchImpl = options.fetchImpl ?? fetch
    this.openExternal = options.openExternal
    this.linkLauncher = options.linkLauncher
    this.linkTimeoutMs = options.linkTimeoutMs ?? DEFAULT_LINK_TIMEOUT_MS
    this.signOutRevokeTimeoutMs =
      options.signOutRevokeTimeoutMs ?? DEFAULT_SIGN_OUT_REVOKE_TIMEOUT_MS
    this.logError = options.logError
    this.now = options.now ?? (() => Date.now())
  }

  private safeLog(message: string, error?: unknown): void {
    if (!this.logError) return
    this.logError(message, error ? redactPlaidLogText(error) : undefined)
  }

  private startController(): AbortController {
    const controller = new AbortController()
    this.inFlight.add(controller)
    return controller
  }

  private finishController(controller: AbortController): void {
    this.inFlight.delete(controller)
  }

  abortAllInFlight(): void {
    for (const controller of this.inFlight) {
      controller.abort()
    }
    this.inFlight.clear()
  }

  /**
   * Non-destructive existence check usable even when the feature flag is OFF
   * so users with pre-existing local Plaid state can still revoke and wipe it.
   */
  hasLocalData(): boolean {
    return this.vault.exists() || this.store.exists()
  }

  getStatus(flagEnabled: boolean): PlaidLocalResult<PlaidLocalStatus> {
    if (!flagEnabled) {
      return { ok: false, code: "flag_disabled" }
    }
    const keychainAvailable = this.vault.available()
    const storageBackend = this.vault.storageBackend()
    if (!keychainAvailable) {
      return {
        ok: true,
        value: {
          connected: false,
          keychainAvailable: false,
          storageBackend,
          hasByoCredentials: false,
          serverRelayApproved: false,
          connections: [],
          cachedAccountCount: 0,
          cachedTransactionCount: 0,
          lastSyncedAt: null,
          lastSyncAttemptAt: null,
          lastSyncErrorCode: null,
          readOnly: true,
          dataLocality: "device_only",
        },
      }
    }

    try {
      const connections = this.vault.listPublicSummaries()
      const hasByoCredentials = this.vault.exists()
        ? this.vault.getByoCredentials() !== null
        : false
      const summary = this.store.getCacheSummary()

      return {
        ok: true,
        value: {
          connected: connections.length > 0,
          keychainAvailable: true,
          storageBackend,
          hasByoCredentials,
          serverRelayApproved: false,
          connections,
          cachedAccountCount: summary.accountCount,
          cachedTransactionCount: summary.transactionCount,
          lastSyncedAt: summary.lastSyncedAt,
          lastSyncAttemptAt: summary.lastSyncAttemptAt,
          lastSyncErrorCode: summary.lastSyncErrorCode,
          readOnly: true,
          dataLocality: "device_only",
        },
      }
    } catch (error) {
      this.safeLog("Plaid local status read failed", error)
      return { ok: false, code: "unavailable" }
    }
  }

  configureByoCredentials(
    flagEnabled: boolean,
    credentials: PlaidByoCredentials
  ): PlaidLocalResult<{ configured: true }> {
    if (!flagEnabled) return { ok: false, code: "flag_disabled" }
    if (!this.vault.available()) return { ok: false, code: "unavailable" }
    if (!credentials.clientId.trim() || !credentials.secret.trim()) {
      return { ok: false, code: "link_failed" }
    }
    try {
      this.vault.saveByoCredentials(credentials)
      return { ok: true, value: { configured: true } }
    } catch (error) {
      this.safeLog("Plaid local BYO credentials save failed", error)
      return { ok: false, code: "unavailable" }
    }
  }

  private async plaidPost<T>(
    environment: PlaidEnvironment,
    path: string,
    body: Record<string, unknown>,
    credentials: PlaidByoCredentials,
    signal: AbortSignal
  ): Promise<T> {
    const host = PLAID_ENVIRONMENT_HOSTS[environment]
    const url = assertAllowedPlaidApiUrl(`https://${host}${path}`)
    const response = await this.fetchImpl(url.toString(), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Plaid-Version": PLAID_API_VERSION,
        "PLAID-CLIENT-ID": credentials.clientId,
        "PLAID-SECRET": credentials.secret,
        "Cache-Control": "no-store",
      },
      body: JSON.stringify(body),
      signal,
    })

    const json = (await response.json().catch(() => ({}))) as Record<
      string,
      unknown
    >
    if (!response.ok) {
      const errorCode =
        typeof json.error_code === "string" ? json.error_code : ""
      if (errorCode === "ITEM_LOGIN_REQUIRED") {
        throw new PlaidServiceError("item_login_required")
      }
      throw new PlaidServiceError(
        path === "/link/token/create" || path === "/link/token/get"
          ? "link_failed"
          : path === "/item/public_token/exchange"
            ? "exchange_failed"
            : path === "/item/remove"
              ? "disconnect_failed"
              : "sync_failed"
      )
    }
    return json as T
  }

  /**
   * Starts the device-side Plaid Link flow (read-only `transactions` product).
   *
   * Until the minimal stateless backend pass-through endpoints are approved
   * and deployed, requires device-local BYO Plaid credentials (Mode B) so
   * zero requests touch Ditto cloud.
   */
  async connect(
    flagEnabled: boolean,
    options: {
      readonly environment?: PlaidEnvironment
      readonly byoCredentials?: PlaidByoCredentials
    } = {}
  ): Promise<PlaidLocalResult<PlaidLocalStatus>> {
    if (!flagEnabled) return { ok: false, code: "flag_disabled" }
    if (!this.vault.available()) return { ok: false, code: "unavailable" }

    const environment: PlaidEnvironment = options.environment ?? "sandbox"
    const credentials = options.byoCredentials ?? this.vault.getByoCredentials()
    if (!credentials) {
      return { ok: false, code: "server_relay_not_enabled" }
    }
    if (options.byoCredentials) {
      this.vault.saveByoCredentials(options.byoCredentials)
    }

    const generation = this.revocationGeneration
    const controller = this.startController()
    try {
      const opaqueClientUserId = `ditto-device-${randomBytes(16).toString("hex")}`
      let completionUrl: string | undefined
      let waitForLoopback: (() => Promise<void>) | undefined
      let closeLoopback: (() => void) | undefined

      if (!this.linkLauncher) {
        const loopback = await this.startLoopbackCallbackListener(
          controller.signal
        )
        completionUrl = loopback.redirectUri
        waitForLoopback = loopback.wait
        closeLoopback = loopback.close
      }

      try {
        const linkRes = await this.plaidPost<{
          link_token?: string
          hosted_link_url?: string
        }>(
          environment,
          "/link/token/create",
          {
            client_name: "Ditto (Local)",
            language: "en",
            country_codes: ["US"],
            products: [...PLAID_READ_ONLY_PRODUCTS],
            user: { client_user_id: opaqueClientUserId },
            hosted_link: completionUrl
              ? { completion_redirect_uri: completionUrl }
              : {},
          },
          credentials,
          controller.signal
        )

        if (!linkRes.link_token) {
          return { ok: false, code: "link_failed" }
        }

        let launchResult: PlaidLinkLaunchResult
        if (this.linkLauncher) {
          launchResult = await this.linkLauncher({
            linkToken: linkRes.link_token,
            hostedLinkUrl: linkRes.hosted_link_url,
            signal: controller.signal,
          })
        } else {
          if (!linkRes.hosted_link_url || !this.openExternal) {
            return { ok: false, code: "link_failed" }
          }
          assertAllowedHostedLinkUrl(linkRes.hosted_link_url)
          await this.openExternal(linkRes.hosted_link_url)
          // Plaid Hosted Link does NOT append public_token to completion_redirect_uri;
          // the redirect signals session completion, then /link/token/get retrieves the token.
          await waitForLoopback!()
          if (
            generation !== this.revocationGeneration ||
            controller.signal.aborted
          ) {
            return { ok: false, code: "cancelled" }
          }
          launchResult = await this.resolveHostedLinkPublicToken(
            environment,
            linkRes.link_token,
            credentials,
            controller.signal
          )
        }

        if (
          generation !== this.revocationGeneration ||
          controller.signal.aborted
        ) {
          return { ok: false, code: "cancelled" }
        }

        const exchangeRes = await this.plaidPost<{
          access_token?: string
          item_id?: string
        }>(
          environment,
          "/item/public_token/exchange",
          { public_token: launchResult.publicToken },
          credentials,
          controller.signal
        )

        if (!exchangeRes.access_token || !exchangeRes.item_id) {
          return { ok: false, code: "exchange_failed" }
        }

        if (
          generation !== this.revocationGeneration ||
          controller.signal.aborted
        ) {
          return { ok: false, code: "cancelled" }
        }

        const saved = this.vault.saveConnection({
          itemId: exchangeRes.item_id,
          accessToken: exchangeRes.access_token,
          environment,
          institutionLabel: launchResult.institutionLabel ?? "",
          connectedAt: new Date(this.now()).toISOString(),
        })

        // Run initial read-only sync into the encrypted local SQLite store.
        await this.sync(flagEnabled, { connectionId: saved.connectionId })
        return this.getStatus(flagEnabled)
      } finally {
        closeLoopback?.()
      }
    } catch (error) {
      if (error instanceof PlaidServiceError) {
        return { ok: false, code: error.code }
      }
      if (controller.signal.aborted) {
        return { ok: false, code: "cancelled" }
      }
      this.safeLog("Plaid local connect failed", error)
      return { ok: false, code: "link_failed" }
    } finally {
      this.finishController(controller)
    }
  }

  /**
   * Incrementally syncs transactions (`/transactions/sync`) and accounts
   * (`/accounts/get`) into the encrypted local SQLite store.
   *
   * On any failure, leaves the prior cached accounts, transactions, and cursor
   * intact and returns `cachePreserved: true`.
   */
  async sync(
    flagEnabled: boolean,
    options: { readonly connectionId?: string } = {}
  ): Promise<PlaidSyncResult> {
    if (!flagEnabled) {
      return {
        ok: false,
        code: "flag_disabled",
        cachePreserved: true,
        cachedAccountCount: 0,
        cachedTransactionCount: 0,
        lastSyncedAt: null,
      }
    }
    if (!this.vault.available()) {
      return {
        ok: false,
        code: "unavailable",
        cachePreserved: true,
        cachedAccountCount: 0,
        cachedTransactionCount: 0,
        lastSyncedAt: null,
      }
    }

    let targets: readonly PlaidSealedConnection[]
    let credentials: PlaidByoCredentials | null
    try {
      if (options.connectionId) {
        const single = this.vault.getConnection(options.connectionId)
        targets = single ? [single] : []
      } else {
        targets = this.vault.listConnections()
      }
      if (targets.length === 0) {
        return {
          ok: false,
          code: "not_connected",
          cachePreserved: true,
          cachedAccountCount: 0,
          cachedTransactionCount: 0,
          lastSyncedAt: null,
        }
      }
      credentials = this.vault.getByoCredentials()
    } catch (error) {
      this.safeLog("Plaid local sync vault read failed", error)
      return {
        ok: false,
        code: "unavailable",
        cachePreserved: true,
        cachedAccountCount: 0,
        cachedTransactionCount: 0,
        lastSyncedAt: null,
      }
    }

    if (!credentials) {
      const pre = this.store.getCacheSummary(options.connectionId)
      return {
        ok: false,
        code: "server_relay_not_enabled",
        cachePreserved: true,
        cachedAccountCount: pre.accountCount,
        cachedTransactionCount: pre.transactionCount,
        lastSyncedAt: pre.lastSyncedAt,
      }
    }

    const generation = this.revocationGeneration
    const controller = this.startController()
    const attemptIso = new Date(this.now()).toISOString()

    let totalAdded = 0
    let totalModified = 0
    let totalRemoved = 0
    let anyHasMore = false
    let firstErrorCode: PlaidLocalErrorCode | null = null

    try {
      for (const connection of targets) {
        if (
          generation !== this.revocationGeneration ||
          controller.signal.aborted
        ) {
          firstErrorCode ??= "cancelled"
          break
        }
        const single = await this.syncSingleConnection(
          connection,
          credentials,
          generation,
          controller,
          attemptIso
        )
        if (single.ok) {
          totalAdded += single.addedCount
          totalModified += single.modifiedCount
          totalRemoved += single.removedCount
          anyHasMore = anyHasMore || single.hasMore
        } else {
          firstErrorCode ??= single.code
          if (single.code === "cancelled") break
        }
      }
    } finally {
      this.finishController(controller)
    }

    const summary = this.store.getCacheSummary(options.connectionId)
    if (firstErrorCode) {
      return {
        ok: false,
        code: firstErrorCode,
        cachePreserved: true,
        cachedAccountCount: summary.accountCount,
        cachedTransactionCount: summary.transactionCount,
        lastSyncedAt: summary.lastSyncedAt,
      }
    }

    return {
      ok: true,
      value: {
        synced: true,
        addedCount: totalAdded,
        modifiedCount: totalModified,
        removedCount: totalRemoved,
        accountCount: summary.accountCount,
        transactionCount: summary.transactionCount,
        hasMore: anyHasMore,
        lastSyncedAt: attemptIso,
      },
    }
  }

  private async syncSingleConnection(
    connection: PlaidSealedConnection,
    credentials: PlaidByoCredentials,
    generation: number,
    controller: AbortController,
    attemptIso: string
  ): Promise<
    | {
        readonly ok: true
        readonly addedCount: number
        readonly modifiedCount: number
        readonly removedCount: number
        readonly hasMore: boolean
      }
    | { readonly ok: false; readonly code: PlaidLocalErrorCode }
  > {
    try {
      const priorState = this.store.getSyncState(connection.connectionId)
      let cursor = priorState?.cursor ?? undefined

      const added: PlaidCachedTransaction[] = []
      const modified: PlaidCachedTransaction[] = []
      const removedIds: string[] = []
      const accountById = new Map<string, PlaidCachedAccount>()

      let hasMore = true
      let page = 0
      let nextCursor = cursor ?? ""

      while (hasMore && page < MAX_SYNC_PAGES) {
        page++
        const syncRes = await this.plaidPost<{
          accounts?: PlaidApiAccountRaw[]
          added?: PlaidApiTransactionRaw[]
          modified?: PlaidApiTransactionRaw[]
          removed?: Array<{ transaction_id?: string }>
          next_cursor?: string
          has_more?: boolean
        }>(
          connection.environment,
          "/transactions/sync",
          {
            access_token: connection.accessToken,
            ...(cursor ? { cursor } : {}),
            count: 100,
          },
          credentials,
          controller.signal
        )

        for (const rawAccount of syncRes.accounts ?? []) {
          const mapped = mapPlaidAccount(
            rawAccount,
            connection.connectionId,
            attemptIso
          )
          if (mapped) accountById.set(mapped.accountId, mapped)
        }
        for (const rawTx of syncRes.added ?? []) {
          const mapped = mapPlaidTransaction(
            rawTx,
            connection.connectionId,
            attemptIso
          )
          if (mapped) added.push(mapped)
        }
        for (const rawTx of syncRes.modified ?? []) {
          const mapped = mapPlaidTransaction(
            rawTx,
            connection.connectionId,
            attemptIso
          )
          if (mapped) modified.push(mapped)
        }
        for (const rem of syncRes.removed ?? []) {
          if (typeof rem.transaction_id === "string" && rem.transaction_id) {
            removedIds.push(rem.transaction_id)
          }
        }

        nextCursor =
          typeof syncRes.next_cursor === "string"
            ? syncRes.next_cursor
            : nextCursor
        cursor = nextCursor || cursor
        hasMore = Boolean(syncRes.has_more)
      }

      // Fetch full account list & balances via free `/accounts/get`.
      const accountsRes = await this.plaidPost<{
        accounts?: PlaidApiAccountRaw[]
      }>(
        connection.environment,
        "/accounts/get",
        { access_token: connection.accessToken },
        credentials,
        controller.signal
      )
      for (const rawAccount of accountsRes.accounts ?? []) {
        const mapped = mapPlaidAccount(
          rawAccount,
          connection.connectionId,
          attemptIso
        )
        if (mapped) accountById.set(mapped.accountId, mapped)
      }

      if (
        generation !== this.revocationGeneration ||
        controller.signal.aborted
      ) {
        return { ok: false, code: "cancelled" }
      }

      this.store.applySyncBatch({
        connectionId: connection.connectionId,
        accounts: [...accountById.values()],
        added,
        modified,
        removedTransactionIds: removedIds,
        nextCursor,
        syncedAt: attemptIso,
      })

      return {
        ok: true,
        addedCount: added.length,
        modifiedCount: modified.length,
        removedCount: removedIds.length,
        hasMore,
      }
    } catch (error) {
      const code: PlaidLocalErrorCode =
        error instanceof PlaidServiceError
          ? error.code
          : controller.signal.aborted
            ? "cancelled"
            : "sync_failed"
      this.safeLog("Plaid local sync failed; preserving cached data", error)
      try {
        this.store.recordSyncFailure(connection.connectionId, code, attemptIso)
      } catch {
        // Never mask the sync failure if state recording fails.
      }
      return { ok: false, code }
    }
  }

  /**
   * Read-only on-device agent tool: returns cached accounts & recent
   * transactions strictly from the local encrypted SQLite store.
   *
   * Never makes write calls, never touches Ditto cloud, and never returns
   * Plaid access_tokens, item_ids, or full account/routing numbers.
   */
  queryAccountsAndRecentTransactions(
    flagEnabled: boolean,
    options: PlaidLocalQueryOptions = {}
  ): PlaidLocalResult<PlaidLocalQueryResult> {
    if (!flagEnabled) return { ok: false, code: "flag_disabled" }
    if (!this.vault.available()) return { ok: false, code: "unavailable" }
    try {
      if (this.vault.listConnections().length === 0) {
        return { ok: false, code: "not_connected" }
      }
      const result = this.store.queryAccountsAndRecentTransactions({
        ...options,
        nowMs: options.nowMs ?? this.now(),
      })
      return { ok: true, value: result }
    } catch (error) {
      this.safeLog("Plaid local query failed", error)
      return { ok: false, code: "unavailable" }
    }
  }

  /**
   * One-tap disconnect: aborts in-flight syncs/links, calls Plaid
   * `/item/remove` for every connected Item, and unconditionally deletes all
   * local tokens, DEK, and encrypted SQLite files.
   *
   * Teardown intentionally ignores the `plaid_local_first` flag so a user who
   * connected while the flag was ON can always revoke and wipe even if the flag
   * is later turned OFF. When no local data exists, returns immediately with
   * zero network calls and zero disk writes.
   */
  async disconnect(
    _flagEnabled = true,
    options: { readonly timeoutMs?: number } = {}
  ): Promise<PlaidLocalResult<PlaidDisconnectOutcome>> {
    this.revocationGeneration++
    this.abortAllInFlight()

    if (!this.hasLocalData()) {
      return {
        ok: true,
        value: {
          disconnected: true,
          revokedRemotely: false,
          localSecretsDeleted: true,
          localCacheDeleted: true,
        },
      }
    }

    let revokedRemotely = false
    try {
      if (this.vault.available() && this.vault.exists()) {
        const connections = this.vault.listConnections()
        const credentials = this.vault.getByoCredentials()
        if (connections.length > 0 && credentials) {
          let allRemoved = true
          for (const conn of connections) {
            const controller = new AbortController()
            const timer =
              typeof options.timeoutMs === "number" && options.timeoutMs > 0
                ? setTimeout(() => controller.abort(), options.timeoutMs)
                : undefined
            try {
              await this.plaidPost<{ request_id?: string }>(
                conn.environment,
                "/item/remove",
                { access_token: conn.accessToken },
                credentials,
                controller.signal
              )
            } catch (error) {
              allRemoved = false
              this.safeLog(
                "Plaid remote /item/remove failed during disconnect; local wipe will still proceed",
                error
              )
            } finally {
              if (timer) clearTimeout(timer)
            }
          }
          revokedRemotely = allRemoved
        }
      }
    } finally {
      this.store.destroyAll()
      this.vault.clear()
    }

    return {
      ok: true,
      value: {
        disconnected: true,
        revokedRemotely,
        localSecretsDeleted: true,
        localCacheDeleted: true,
      },
    }
  }

  /**
   * Bounded best-effort `/item/remove` + unconditional local wipe on Ditto
   * account sign-out / switch so Plaid Items are not orphaned and billed.
   */
  async clearForSignOut(): Promise<void> {
    await this.disconnect(true, { timeoutMs: this.signOutRevokeTimeoutMs })
  }

  shutdown(): void {
    this.abortAllInFlight()
    this.store.close()
  }

  private async resolveHostedLinkPublicToken(
    environment: PlaidEnvironment,
    linkToken: string,
    credentials: PlaidByoCredentials,
    signal: AbortSignal
  ): Promise<PlaidLinkLaunchResult> {
    const res = await this.plaidPost<{
      link_sessions?: Array<{
        finished_at?: string | null
        results?: {
          item_add_results?: Array<{
            public_token?: string
            institution?: { name?: string | null } | null
          }>
        } | null
        on_success?: {
          public_token?: string
          metadata?: { institution?: { name?: string | null } | null } | null
        } | null
        exit?: unknown
        on_exit?: unknown
      }>
    }>(
      environment,
      "/link/token/get",
      { link_token: linkToken },
      credentials,
      signal
    )

    const sessions = [...(res.link_sessions ?? [])].reverse()
    for (const session of sessions) {
      const itemAdd = session.results?.item_add_results?.find(
        (item) => typeof item.public_token === "string" && item.public_token
      )
      if (itemAdd?.public_token) {
        return {
          publicToken: itemAdd.public_token,
          institutionLabel: itemAdd.institution?.name ?? undefined,
        }
      }
      if (
        typeof session.on_success?.public_token === "string" &&
        session.on_success.public_token
      ) {
        return {
          publicToken: session.on_success.public_token,
          institutionLabel:
            session.on_success.metadata?.institution?.name ?? undefined,
        }
      }
    }

    if (sessions.some((s) => Boolean(s.exit || s.on_exit))) {
      throw new PlaidServiceError("cancelled")
    }
    throw new PlaidServiceError("link_failed")
  }

  private startLoopbackCallbackListener(signal: AbortSignal): Promise<{
    redirectUri: string
    wait: () => Promise<void>
    close: () => void
  }> {
    const state = randomBytes(24).toString("hex")
    return new Promise((resolveStart, rejectStart) => {
      let settled = false
      let resolveWait!: () => void
      let rejectWait!: (err: unknown) => void
      const waitPromise = new Promise<void>((res, rej) => {
        resolveWait = res
        rejectWait = rej
      })

      const server = createServer(
        (req: IncomingMessage, res: ServerResponse) => {
          res.setHeader("Cache-Control", "no-store")
          res.setHeader("Referrer-Policy", "no-referrer")
          try {
            const parsed = new URL(req.url ?? "/", "http://127.0.0.1")
            if (parsed.pathname !== "/plaid/callback") {
              res.statusCode = 404
              res.end("Not found")
              return
            }
            const receivedState = parsed.searchParams.get("state") ?? ""
            if (!safeCompare(receivedState, state)) {
              res.statusCode = 400
              res.end("Invalid callback")
              return
            }
            res.statusCode = 200
            res.setHeader("Content-Type", "text/html; charset=utf-8")
            res.end(
              "<!doctype html><html><body><p>Link complete. You can return to Ditto.</p></body></html>"
            )
            if (!settled) {
              settled = true
              resolveWait()
            }
          } catch {
            res.statusCode = 400
            res.end("Bad request")
          }
        }
      )

      const cleanup = () => {
        clearTimeout(timer)
        signal.removeEventListener("abort", onAbort)
        try {
          server.close()
        } catch {
          // Ignore close errors.
        }
      }

      const onAbort = () => {
        if (!settled) {
          settled = true
          rejectWait(new PlaidServiceError("cancelled"))
        }
        cleanup()
      }

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true
          rejectWait(new PlaidServiceError("timeout"))
        }
        cleanup()
      }, this.linkTimeoutMs)

      signal.addEventListener("abort", onAbort, { once: true })

      server.on("error", (err) => {
        if (!settled) {
          settled = true
          rejectStart(err)
          rejectWait(err)
        }
        cleanup()
      })

      server.listen(0, "127.0.0.1", () => {
        const address = server.address()
        if (!address || typeof address === "string") {
          cleanup()
          rejectStart(new PlaidServiceError("link_failed"))
          return
        }
        resolveStart({
          redirectUri: `http://127.0.0.1:${address.port}/plaid/callback?state=${state}`,
          wait: () => waitPromise,
          close: cleanup,
        })
      })
    })
  }
}

function assertAllowedHostedLinkUrl(rawUrl: string): void {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw new PlaidServiceError("disallowed_host")
  }
  const host = parsed.hostname.toLowerCase()
  if (
    parsed.protocol !== "https:" ||
    (host !== "hosted.plaid.com" && !host.endsWith(".plaid.com"))
  ) {
    throw new PlaidServiceError("disallowed_host")
  }
}

export interface PlaidLocalDesktopHandle {
  readonly service: PlaidLocalService
  clearForSignOut(): Promise<void>
  shutdown(): void
}

export function registerPlaidLocal(options: {
  readonly trustedSender: (event: IpcMainInvokeEvent) => boolean
  readonly isQuitting: () => boolean
  readonly openExternal: (url: string) => Promise<void>
  readonly logError: (message: string, error?: unknown) => void
  readonly cipher?: SecretCipher
  readonly dir?: string
}): PlaidLocalDesktopHandle {
  const service = new PlaidLocalService({
    dir: options.dir ?? join(app.getPath("userData"), PLAID_LOCAL_DIR),
    cipher: options.cipher ?? safeStorage,
    openExternal: options.openExternal,
    logError: (msg, detail) => options.logError(msg, detail),
  })

  ipcMain.handle(
    "desktop:plaid-local:status",
    (event, payload: unknown): PlaidLocalResult<PlaidLocalStatus> => {
      if (options.isQuitting() || !options.trustedSender(event)) {
        return { ok: false, code: "unavailable" }
      }
      const flagEnabled =
        typeof payload === "object" &&
        payload !== null &&
        (payload as { flagEnabled?: unknown }).flagEnabled === true
      return service.getStatus(flagEnabled)
    }
  )

  ipcMain.handle(
    "desktop:plaid-local:configure-byo",
    (event, payload: unknown): PlaidLocalResult<{ configured: true }> => {
      if (options.isQuitting() || !options.trustedSender(event)) {
        return { ok: false, code: "unavailable" }
      }
      const req =
        typeof payload === "object" && payload !== null
          ? (payload as {
              flagEnabled?: unknown
              clientId?: unknown
              secret?: unknown
            })
          : {}
      if (typeof req.clientId !== "string" || typeof req.secret !== "string") {
        return { ok: false, code: "link_failed" }
      }
      return service.configureByoCredentials(req.flagEnabled === true, {
        clientId: req.clientId,
        secret: req.secret,
      })
    }
  )

  ipcMain.handle(
    "desktop:plaid-local:connect",
    async (
      event,
      payload: unknown
    ): Promise<PlaidLocalResult<PlaidLocalStatus>> => {
      if (options.isQuitting() || !options.trustedSender(event)) {
        return { ok: false, code: "unavailable" }
      }
      const req =
        typeof payload === "object" && payload !== null
          ? (payload as {
              flagEnabled?: unknown
              environment?: unknown
              byoCredentials?: { clientId?: unknown; secret?: unknown }
            })
          : {}
      const flagEnabled = req.flagEnabled === true
      const environment: PlaidEnvironment =
        req.environment === "production" ? "production" : "sandbox"
      const byoCredentials =
        req.byoCredentials &&
        typeof req.byoCredentials.clientId === "string" &&
        typeof req.byoCredentials.secret === "string" &&
        req.byoCredentials.clientId.trim().length > 0 &&
        req.byoCredentials.secret.trim().length > 0
          ? {
              clientId: req.byoCredentials.clientId,
              secret: req.byoCredentials.secret,
            }
          : undefined
      return service.connect(flagEnabled, {
        environment,
        ...(byoCredentials ? { byoCredentials } : {}),
      })
    }
  )

  ipcMain.handle(
    "desktop:plaid-local:sync",
    async (event, payload: unknown): Promise<PlaidSyncResult> => {
      if (options.isQuitting() || !options.trustedSender(event)) {
        return {
          ok: false,
          code: "unavailable",
          cachePreserved: true,
          cachedAccountCount: 0,
          cachedTransactionCount: 0,
          lastSyncedAt: null,
        }
      }
      const req =
        typeof payload === "object" && payload !== null
          ? (payload as { flagEnabled?: unknown; connectionId?: unknown })
          : {}
      return service.sync(req.flagEnabled === true, {
        connectionId:
          typeof req.connectionId === "string" ? req.connectionId : undefined,
      })
    }
  )

  ipcMain.handle(
    "desktop:plaid-local:query",
    (event, payload: unknown): PlaidLocalResult<PlaidLocalQueryResult> => {
      if (options.isQuitting() || !options.trustedSender(event)) {
        return { ok: false, code: "unavailable" }
      }
      const req =
        typeof payload === "object" && payload !== null
          ? (payload as {
              flagEnabled?: unknown
              accountId?: unknown
              limit?: unknown
              days?: unknown
              search?: unknown
              includePending?: unknown
            })
          : {}
      return service.queryAccountsAndRecentTransactions(
        req.flagEnabled === true,
        {
          accountId:
            typeof req.accountId === "string" ? req.accountId : undefined,
          limit:
            typeof req.limit === "number" &&
            Number.isFinite(req.limit) &&
            req.limit > 0
              ? Math.min(Math.floor(req.limit), 500)
              : undefined,
          days:
            typeof req.days === "number" &&
            Number.isFinite(req.days) &&
            req.days > 0
              ? Math.min(req.days, 3650)
              : undefined,
          search: typeof req.search === "string" ? req.search : undefined,
          includePending:
            typeof req.includePending === "boolean"
              ? req.includePending
              : undefined,
        }
      )
    }
  )

  ipcMain.handle(
    "desktop:plaid-local:has-local-data",
    (
      event
    ):
      | { readonly ok: true; readonly hasLocalData: boolean }
      | { readonly ok: false } => {
      if (options.isQuitting() || !options.trustedSender(event)) {
        return { ok: false }
      }
      return { ok: true, hasLocalData: service.hasLocalData() }
    }
  )

  ipcMain.handle(
    "desktop:plaid-local:disconnect",
    async (event): Promise<PlaidLocalResult<PlaidDisconnectOutcome>> => {
      if (options.isQuitting() || !options.trustedSender(event)) {
        return { ok: false, code: "unavailable" }
      }
      return service.disconnect(true)
    }
  )

  return {
    service,
    clearForSignOut: () => service.clearForSignOut(),
    shutdown: () => service.shutdown(),
  }
}
