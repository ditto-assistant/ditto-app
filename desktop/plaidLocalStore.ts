/**
 * AES-256-GCM encrypted local SQLite store for Plaid accounts, balances,
 * transactions, and sync cursors.
 *
 * Security invariants:
 * - Lives strictly inside the user's device app-data directory
 *   (`<userData>/plaid-local/plaid.sqlite`), `0o700` dir + `0o600` file,
 *   refusing symlinks.
 * - Every account payload, transaction payload, and sync cursor is encrypted
 *   with AES-256-GCM using the 32-byte DEK sealed in OS Keychain
 *   (`PlaidLocalVault`), with a fresh 96-bit IV per write and AAD bound to
 *   `<table>:<rowId>`. No bank names, account names, masks, account numbers,
 *   balances, amounts, or transaction descriptions appear in plaintext on disk.
 * - Read-only financial schema: never stores full bank account numbers or ACH
 *   routing numbers; strips them defensively if present on incoming objects.
 * - Atomic sync batches: all added/modified/removed transactions, accounts,
 *   and cursor updates commit inside one SQLite `BEGIN IMMEDIATE ... COMMIT`
 *   transaction. Any failure rolls back cleanly, leaving the prior cache
 *   intact.
 * - Complete local wipe: `destroyAll()` closes SQLite and unlinks the DB plus
 *   `-wal` and `-shm` sidecar files.
 */
import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
} from "node:crypto"
import { chmodSync, lstatSync, mkdirSync, rmSync } from "node:fs"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"

export const PLAID_LOCAL_DB_FILE = "plaid.sqlite"

export interface PlaidCachedBalances {
  readonly available: number | null
  readonly current: number | null
  readonly limit: number | null
  readonly isoCurrencyCode: string | null
}

export interface PlaidCachedAccount {
  readonly accountId: string
  readonly connectionId: string
  readonly name: string
  readonly officialName: string | null
  /** Last 2–4 digits only (Plaid mask). Never a full account number. */
  readonly mask: string | null
  readonly type: string
  readonly subtype: string | null
  readonly balances: PlaidCachedBalances
  readonly updatedAt: string
}

export interface PlaidCachedTransaction {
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

export interface PlaidSyncState {
  readonly connectionId: string
  readonly cursor: string | null
  readonly lastSyncedAt: string | null
  readonly lastSyncAttemptAt: string | null
  readonly lastSyncErrorCode: string | null
}

export interface PlaidSyncBatch {
  readonly connectionId: string
  readonly accounts: readonly PlaidCachedAccount[]
  readonly added: readonly PlaidCachedTransaction[]
  readonly modified: readonly PlaidCachedTransaction[]
  readonly removedTransactionIds: readonly string[]
  readonly nextCursor: string
  readonly syncedAt: string
}

export interface PlaidLocalQueryOptions {
  readonly connectionId?: string
  readonly accountId?: string
  readonly limit?: number
  readonly days?: number
  readonly search?: string
  readonly includePending?: boolean
  readonly nowMs?: number
}

export interface PlaidLocalQueryResult {
  readonly dataLocality: "device_only"
  readonly readOnly: true
  readonly zdrRequired: true
  readonly accounts: readonly PlaidCachedAccount[]
  readonly transactions: readonly PlaidCachedTransaction[]
  readonly totalCachedAccounts: number
  readonly totalCachedTransactions: number
  readonly lastSyncedAt: string | null
  readonly lastSyncErrorCode: string | null
}

export interface PlaidCacheSummary {
  readonly accountCount: number
  readonly transactionCount: number
  readonly lastSyncedAt: string | null
  readonly lastSyncAttemptAt: string | null
  readonly lastSyncErrorCode: string | null
}

function assertNotSymlink(path: string): void {
  try {
    if (lstatSync(path).isSymbolicLink()) {
      throw new Error("Refusing symlink in Plaid local store path")
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return
    throw error
  }
}

function assertValidKey(dek: Buffer): void {
  if (!Buffer.isBuffer(dek) || dek.length !== 32) {
    throw new Error("Plaid local store requires a 32-byte AES-256-GCM key")
  }
}

function sealJson(dek: Buffer, aad: string, value: unknown): Buffer {
  const iv = randomBytes(12)
  const cipher = createCipheriv("aes-256-gcm", dek, iv)
  cipher.setAAD(Buffer.from(aad, "utf8"))
  const plaintext = Buffer.from(JSON.stringify(value), "utf8")
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()])
  const tag = cipher.getAuthTag()
  return Buffer.concat([iv, tag, ciphertext])
}

function deriveRowId(
  dek: Buffer,
  namespace: "acct" | "tx",
  connectionId: string,
  externalId: string
): string {
  return createHmac("sha256", dek)
    .update(`${namespace}:${connectionId}:${externalId}`)
    .digest("hex")
}

function openJson<T>(dek: Buffer, aad: string, blob: Uint8Array): T {
  const buf = Buffer.from(blob)
  if (buf.length < 12 + 16) {
    throw new Error("Encrypted Plaid store payload is truncated")
  }
  const iv = buf.subarray(0, 12)
  const tag = buf.subarray(12, 28)
  const ciphertext = buf.subarray(28)
  const decipher = createDecipheriv("aes-256-gcm", dek, iv)
  decipher.setAAD(Buffer.from(aad, "utf8"))
  decipher.setAuthTag(tag)
  const plaintext = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ])
  return JSON.parse(plaintext.toString("utf8")) as T
}

function sanitizeMask(mask: string | null | undefined): string | null {
  if (typeof mask !== "string") return null
  const digits = mask.replace(/[^0-9A-Za-z]/g, "")
  if (digits.length === 0) return null
  // Plaid masks are 2–4 characters; never store a longer account identifier.
  return digits.slice(-4)
}

function sanitizeAccount(account: PlaidCachedAccount): PlaidCachedAccount {
  return {
    accountId: account.accountId,
    connectionId: account.connectionId,
    name: account.name,
    officialName: account.officialName ?? null,
    mask: sanitizeMask(account.mask),
    type: account.type,
    subtype: account.subtype ?? null,
    balances: {
      available:
        typeof account.balances.available === "number"
          ? account.balances.available
          : null,
      current:
        typeof account.balances.current === "number"
          ? account.balances.current
          : null,
      limit:
        typeof account.balances.limit === "number"
          ? account.balances.limit
          : null,
      isoCurrencyCode: account.balances.isoCurrencyCode ?? null,
    },
    updatedAt: account.updatedAt,
  }
}

function sanitizeTransaction(
  tx: PlaidCachedTransaction
): PlaidCachedTransaction {
  return {
    transactionId: tx.transactionId,
    connectionId: tx.connectionId,
    accountId: tx.accountId,
    date: tx.date,
    amount: tx.amount,
    isoCurrencyCode: tx.isoCurrencyCode ?? null,
    name: tx.name,
    merchantName: tx.merchantName ?? null,
    category: Array.isArray(tx.category)
      ? tx.category.filter((c): c is string => typeof c === "string")
      : [],
    pending: Boolean(tx.pending),
    updatedAt: tx.updatedAt,
  }
}

export class PlaidLocalStore {
  readonly dbPath: string
  private db: DatabaseSync | null = null

  constructor(
    readonly dir: string,
    private readonly getKey: () => Buffer
  ) {
    this.dbPath = join(dir, PLAID_LOCAL_DB_FILE)
  }

  exists(): boolean {
    try {
      const stat = lstatSync(this.dbPath)
      return !stat.isSymbolicLink() && stat.isFile()
    } catch {
      return false
    }
  }

  private ensureOpen(): { db: DatabaseSync; dek: Buffer } {
    const dek = this.getKey()
    assertValidKey(dek)

    if (this.db) {
      return { db: this.db, dek }
    }

    assertNotSymlink(this.dir)
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    assertNotSymlink(this.dir)
    try {
      chmodSync(this.dir, 0o700)
    } catch {
      // Non-POSIX filesystems ignore chmod.
    }
    assertNotSymlink(this.dbPath)

    const db = new DatabaseSync(this.dbPath)
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      PRAGMA secure_delete = ON;

      CREATE TABLE IF NOT EXISTS plaid_sync_state (
        connection_id TEXT PRIMARY KEY,
        cursor_enc BLOB,
        last_synced_at TEXT,
        last_sync_attempt_at TEXT,
        last_sync_error_code TEXT
      );

      CREATE TABLE IF NOT EXISTS plaid_accounts (
        row_id TEXT PRIMARY KEY,
        connection_id TEXT NOT NULL,
        payload_enc BLOB NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_plaid_accounts_conn
        ON plaid_accounts(connection_id);

      CREATE TABLE IF NOT EXISTS plaid_transactions (
        row_id TEXT PRIMARY KEY,
        connection_id TEXT NOT NULL,
        payload_enc BLOB NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_plaid_transactions_conn
        ON plaid_transactions(connection_id);
    `)

    try {
      chmodSync(this.dbPath, 0o600)
    } catch {
      // Non-POSIX filesystems ignore chmod.
    }

    this.db = db
    return { db, dek }
  }

  close(): void {
    if (!this.db) return
    try {
      this.db.close()
    } finally {
      this.db = null
    }
  }

  getSyncState(connectionId: string): PlaidSyncState | null {
    if (!this.exists()) return null
    const { db, dek } = this.ensureOpen()
    const row = db
      .prepare(
        `SELECT connection_id, cursor_enc, last_synced_at, last_sync_attempt_at, last_sync_error_code
         FROM plaid_sync_state WHERE connection_id = ?`
      )
      .get(connectionId) as
      | {
          connection_id: string
          cursor_enc: Uint8Array | null
          last_synced_at: string | null
          last_sync_attempt_at: string | null
          last_sync_error_code: string | null
        }
      | undefined
    if (!row) return null
    const cursor =
      row.cursor_enc !== null
        ? openJson<{ cursor: string }>(
            dek,
            `sync_state:${row.connection_id}`,
            row.cursor_enc
          ).cursor
        : null
    return {
      connectionId: row.connection_id,
      cursor,
      lastSyncedAt: row.last_synced_at,
      lastSyncAttemptAt: row.last_sync_attempt_at,
      lastSyncErrorCode: row.last_sync_error_code,
    }
  }

  /**
   * Commits an entire sync result atomically. If any write throws, SQLite
   * rolls back so the prior accounts, transactions, and cursor remain intact.
   */
  applySyncBatch(batch: PlaidSyncBatch): void {
    const { db, dek } = this.ensureOpen()
    db.exec("BEGIN IMMEDIATE")
    try {
      const upsertAccount = db.prepare(
        `INSERT INTO plaid_accounts (row_id, connection_id, payload_enc, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(row_id) DO UPDATE SET
           payload_enc = excluded.payload_enc,
           updated_at = excluded.updated_at`
      )
      for (const rawAccount of batch.accounts) {
        const account = sanitizeAccount(rawAccount)
        const rowId = deriveRowId(
          dek,
          "acct",
          batch.connectionId,
          account.accountId
        )
        upsertAccount.run(
          rowId,
          batch.connectionId,
          sealJson(dek, `accounts:${rowId}`, account),
          account.updatedAt
        )
      }

      const upsertTx = db.prepare(
        `INSERT INTO plaid_transactions (row_id, connection_id, payload_enc, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(row_id) DO UPDATE SET
           payload_enc = excluded.payload_enc,
           updated_at = excluded.updated_at`
      )
      for (const rawTx of [...batch.added, ...batch.modified]) {
        const tx = sanitizeTransaction(rawTx)
        const rowId = deriveRowId(
          dek,
          "tx",
          batch.connectionId,
          tx.transactionId
        )
        upsertTx.run(
          rowId,
          batch.connectionId,
          sealJson(dek, `transactions:${rowId}`, tx),
          tx.updatedAt
        )
      }

      const deleteTx = db.prepare(
        `DELETE FROM plaid_transactions WHERE row_id = ?`
      )
      for (const txId of batch.removedTransactionIds) {
        deleteTx.run(deriveRowId(dek, "tx", batch.connectionId, txId))
      }

      const cursorEnc = sealJson(dek, `sync_state:${batch.connectionId}`, {
        cursor: batch.nextCursor,
      })
      db.prepare(
        `INSERT INTO plaid_sync_state (
           connection_id, cursor_enc, last_synced_at, last_sync_attempt_at, last_sync_error_code
         ) VALUES (?, ?, ?, ?, NULL)
         ON CONFLICT(connection_id) DO UPDATE SET
           cursor_enc = excluded.cursor_enc,
           last_synced_at = excluded.last_synced_at,
           last_sync_attempt_at = excluded.last_sync_attempt_at,
           last_sync_error_code = NULL`
      ).run(batch.connectionId, cursorEnc, batch.syncedAt, batch.syncedAt)

      db.exec("COMMIT")
    } catch (error) {
      try {
        db.exec("ROLLBACK")
      } catch {
        // Ignore rollback error if transaction already closed.
      }
      throw error
    }
  }

  /**
   * Records a non-sensitive sync error code while preserving the existing
   * cursor, accounts, and transactions completely intact.
   */
  recordSyncFailure(
    connectionId: string,
    safeErrorCode: string,
    attemptedAt: string = new Date().toISOString()
  ): void {
    const { db } = this.ensureOpen()
    db.prepare(
      `INSERT INTO plaid_sync_state (
         connection_id, cursor_enc, last_synced_at, last_sync_attempt_at, last_sync_error_code
       ) VALUES (?, NULL, NULL, ?, ?)
       ON CONFLICT(connection_id) DO UPDATE SET
         last_sync_attempt_at = excluded.last_sync_attempt_at,
         last_sync_error_code = excluded.last_sync_error_code`
    ).run(connectionId, attemptedAt, safeErrorCode)
  }

  getCacheSummary(connectionId?: string): PlaidCacheSummary {
    if (!this.exists()) {
      return {
        accountCount: 0,
        transactionCount: 0,
        lastSyncedAt: null,
        lastSyncAttemptAt: null,
        lastSyncErrorCode: null,
      }
    }
    const { db } = this.ensureOpen()
    const accountRow = (
      connectionId
        ? db
            .prepare(
              `SELECT COUNT(*) AS count FROM plaid_accounts WHERE connection_id = ?`
            )
            .get(connectionId)
        : db.prepare(`SELECT COUNT(*) AS count FROM plaid_accounts`).get()
    ) as { count: number }

    const txRow = (
      connectionId
        ? db
            .prepare(
              `SELECT COUNT(*) AS count FROM plaid_transactions WHERE connection_id = ?`
            )
            .get(connectionId)
        : db.prepare(`SELECT COUNT(*) AS count FROM plaid_transactions`).get()
    ) as { count: number }

    const stateRow = (
      connectionId
        ? db
            .prepare(
              `SELECT last_synced_at, last_sync_attempt_at, last_sync_error_code
               FROM plaid_sync_state WHERE connection_id = ?`
            )
            .get(connectionId)
        : db
            .prepare(
              `SELECT last_synced_at, last_sync_attempt_at, last_sync_error_code
               FROM plaid_sync_state ORDER BY COALESCE(last_sync_attempt_at, last_synced_at) DESC LIMIT 1`
            )
            .get()
    ) as
      | {
          last_synced_at: string | null
          last_sync_attempt_at: string | null
          last_sync_error_code: string | null
        }
      | undefined

    return {
      accountCount: Number(accountRow?.count ?? 0),
      transactionCount: Number(txRow?.count ?? 0),
      lastSyncedAt: stateRow?.last_synced_at ?? null,
      lastSyncAttemptAt: stateRow?.last_sync_attempt_at ?? null,
      lastSyncErrorCode: stateRow?.last_sync_error_code ?? null,
    }
  }

  /**
   * Read-only local query powering both the UI summary and the on-device
   * agent tool (`plaid_local_accounts_and_transactions`).
   */
  queryAccountsAndRecentTransactions(
    options: PlaidLocalQueryOptions = {}
  ): PlaidLocalQueryResult {
    const summary = this.getCacheSummary(options.connectionId)
    if (!this.exists()) {
      return {
        dataLocality: "device_only",
        readOnly: true,
        zdrRequired: true,
        accounts: [],
        transactions: [],
        totalCachedAccounts: 0,
        totalCachedTransactions: 0,
        lastSyncedAt: null,
        lastSyncErrorCode: null,
      }
    }

    const { db, dek } = this.ensureOpen()
    const accountRows = (
      options.connectionId
        ? db
            .prepare(
              `SELECT row_id, payload_enc FROM plaid_accounts WHERE connection_id = ?`
            )
            .all(options.connectionId)
        : db.prepare(`SELECT row_id, payload_enc FROM plaid_accounts`).all()
    ) as Array<{ row_id: string; payload_enc: Uint8Array }>

    let accounts = accountRows.map((row) =>
      sanitizeAccount(
        openJson<PlaidCachedAccount>(
          dek,
          `accounts:${row.row_id}`,
          row.payload_enc
        )
      )
    )
    if (options.accountId) {
      accounts = accounts.filter((a) => a.accountId === options.accountId)
    }

    const txRows = (
      options.connectionId
        ? db
            .prepare(
              `SELECT row_id, payload_enc FROM plaid_transactions WHERE connection_id = ?`
            )
            .all(options.connectionId)
        : db.prepare(`SELECT row_id, payload_enc FROM plaid_transactions`).all()
    ) as Array<{ row_id: string; payload_enc: Uint8Array }>

    let transactions = txRows.map((row) =>
      sanitizeTransaction(
        openJson<PlaidCachedTransaction>(
          dek,
          `transactions:${row.row_id}`,
          row.payload_enc
        )
      )
    )

    if (options.accountId) {
      transactions = transactions.filter(
        (tx) => tx.accountId === options.accountId
      )
    }
    if (options.includePending === false) {
      transactions = transactions.filter((tx) => !tx.pending)
    }
    if (
      typeof options.days === "number" &&
      Number.isFinite(options.days) &&
      options.days > 0
    ) {
      const boundedDays = Math.min(options.days, 3650)
      const cutoffMs =
        (options.nowMs ?? Date.now()) - boundedDays * 24 * 60 * 60 * 1000
      const cutoffIsoDate = new Date(cutoffMs).toISOString().slice(0, 10)
      transactions = transactions.filter((tx) => tx.date >= cutoffIsoDate)
    }
    if (options.search && options.search.trim().length > 0) {
      const q = options.search.trim().toLowerCase()
      transactions = transactions.filter(
        (tx) =>
          tx.name.toLowerCase().includes(q) ||
          (tx.merchantName?.toLowerCase().includes(q) ?? false) ||
          tx.category.some((c) => c.toLowerCase().includes(q))
      )
    }

    transactions.sort((a, b) => {
      if (a.date !== b.date) return b.date.localeCompare(a.date)
      return b.transactionId.localeCompare(a.transactionId)
    })

    const limit =
      typeof options.limit === "number" &&
      Number.isFinite(options.limit) &&
      options.limit > 0
        ? Math.min(Math.floor(options.limit), 500)
        : 50
    transactions = transactions.slice(0, limit)

    return {
      dataLocality: "device_only",
      readOnly: true,
      zdrRequired: true,
      accounts,
      transactions,
      totalCachedAccounts: summary.accountCount,
      totalCachedTransactions: summary.transactionCount,
      lastSyncedAt: summary.lastSyncedAt,
      lastSyncErrorCode: summary.lastSyncErrorCode,
    }
  }

  deleteConnectionData(connectionId: string): void {
    if (!this.exists()) return
    const { db } = this.ensureOpen()
    db.exec("BEGIN IMMEDIATE")
    try {
      db.prepare(`DELETE FROM plaid_transactions WHERE connection_id = ?`).run(
        connectionId
      )
      db.prepare(`DELETE FROM plaid_accounts WHERE connection_id = ?`).run(
        connectionId
      )
      db.prepare(`DELETE FROM plaid_sync_state WHERE connection_id = ?`).run(
        connectionId
      )
      db.exec("COMMIT")
    } catch (error) {
      try {
        db.exec("ROLLBACK")
      } catch {
        // Ignore rollback errors.
      }
      throw error
    }
  }

  /** Closes SQLite and deletes the database + WAL/SHM sidecars completely. */
  destroyAll(): void {
    this.close()
    for (const suffix of ["", "-wal", "-shm"]) {
      try {
        rmSync(`${this.dbPath}${suffix}`, { force: true })
      } catch {
        // Ignore cleanup errors for missing files.
      }
    }
  }
}
