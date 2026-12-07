import { randomBytes } from "node:crypto"
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { PlaidLocalStore } from "./plaidLocalStore"

describe("PlaidLocalStore", () => {
  let dir: string
  let dek: Buffer
  let store: PlaidLocalStore

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "ditto-plaid-store-"))
    dek = randomBytes(32)
    store = new PlaidLocalStore(dir, () => dek)
  })

  afterEach(() => {
    store.destroyAll()
    rmSync(dir, { recursive: true, force: true })
  })

  it("encrypts all accounts, transactions, and cursors at rest with AES-256-GCM", () => {
    store.applySyncBatch({
      connectionId: "conn-1",
      accounts: [
        {
          accountId: "acct-1",
          connectionId: "conn-1",
          name: "Fixture Everyday Checking",
          officialName: "Fixture Premier Checking",
          mask: "998877665544", // deliberately oversized to verify truncation to last 4
          type: "depository",
          subtype: "checking",
          balances: {
            available: 1234.56,
            current: 1280.12,
            limit: null,
            isoCurrencyCode: "USD",
          },
          updatedAt: "2026-12-05T18:00:00.000Z",
        },
      ],
      added: [
        {
          transactionId: "tx-1",
          connectionId: "conn-1",
          accountId: "acct-1",
          date: "2026-12-04",
          amount: 42.75,
          isoCurrencyCode: "USD",
          name: "Coffee Roasters Fixture",
          merchantName: "Roaster Alpha",
          category: ["FOOD_AND_DRINK", "COFFEE"],
          pending: false,
          updatedAt: "2026-12-05T18:00:00.000Z",
        },
      ],
      modified: [],
      removedTransactionIds: [],
      nextCursor: "cursor-secret-value-123",
      syncedAt: "2026-12-05T18:00:00.000Z",
    })

    // Close DB to flush WAL so all persisted bytes are inspected.
    store.close()

    const diskChunks: string[] = []
    for (const suffix of ["", "-wal", "-shm"]) {
      const p = `${store.dbPath}${suffix}`
      if (existsSync(p)) {
        diskChunks.push(readFileSync(p).toString("latin1"))
      }
    }
    const rawDisk = diskChunks.join("\n")
    expect(rawDisk.length).toBeGreaterThan(0)
    expect(rawDisk).not.toContain("acct-1")
    expect(rawDisk).not.toContain("tx-1")
    expect(rawDisk).not.toContain("Fixture Everyday Checking")
    expect(rawDisk).not.toContain("Roaster Alpha")
    expect(rawDisk).not.toContain("Coffee Roasters Fixture")
    expect(rawDisk).not.toContain("998877665544")
    expect(rawDisk).not.toContain("1234.56")
    expect(rawDisk).not.toContain("42.75")
    expect(rawDisk).not.toContain("cursor-secret-value-123")

    const queried = store.queryAccountsAndRecentTransactions({
      nowMs: Date.parse("2026-12-05T19:00:00.000Z"),
    })
    expect(queried.dataLocality).toBe("device_only")
    expect(queried.readOnly).toBe(true)
    expect(queried.zdrRequired).toBe(true)
    expect(queried.accounts).toHaveLength(1)
    expect(queried.accounts[0]?.mask).toBe("5544")
    expect(queried.transactions).toHaveLength(1)
    expect(queried.transactions[0]?.merchantName).toBe("Roaster Alpha")
    expect(store.getSyncState("conn-1")?.cursor).toBe("cursor-secret-value-123")
  })

  it("preserves cached accounts, transactions, and cursor when recording a sync failure", () => {
    store.applySyncBatch({
      connectionId: "conn-1",
      accounts: [
        {
          accountId: "acct-1",
          connectionId: "conn-1",
          name: "Checking",
          officialName: null,
          mask: "1111",
          type: "depository",
          subtype: "checking",
          balances: {
            available: 500,
            current: 500,
            limit: null,
            isoCurrencyCode: "USD",
          },
          updatedAt: "2026-12-05T18:00:00.000Z",
        },
      ],
      added: [
        {
          transactionId: "tx-1",
          connectionId: "conn-1",
          accountId: "acct-1",
          date: "2026-12-04",
          amount: 19.99,
          isoCurrencyCode: "USD",
          name: "Bookshop",
          merchantName: "Bookshop",
          category: ["SHOPPING"],
          pending: false,
          updatedAt: "2026-12-05T18:00:00.000Z",
        },
      ],
      modified: [],
      removedTransactionIds: [],
      nextCursor: "cursor-v1",
      syncedAt: "2026-12-05T18:00:00.000Z",
    })

    store.recordSyncFailure("conn-1", "sync_failed", "2026-12-05T18:30:00.000Z")

    const state = store.getSyncState("conn-1")
    expect(state?.cursor).toBe("cursor-v1")
    expect(state?.lastSyncedAt).toBe("2026-12-05T18:00:00.000Z")
    expect(state?.lastSyncErrorCode).toBe("sync_failed")

    const result = store.queryAccountsAndRecentTransactions()
    expect(result.accounts).toHaveLength(1)
    expect(result.transactions).toHaveLength(1)
    expect(result.lastSyncErrorCode).toBe("sync_failed")
  })

  it("destroys sqlite, wal, and shm files completely on destroyAll", () => {
    store.applySyncBatch({
      connectionId: "conn-1",
      accounts: [],
      added: [],
      modified: [],
      removedTransactionIds: [],
      nextCursor: "c1",
      syncedAt: "2026-12-05T18:00:00.000Z",
    })
    expect(existsSync(store.dbPath)).toBe(true)

    store.destroyAll()
    expect(existsSync(store.dbPath)).toBe(false)
    expect(existsSync(`${store.dbPath}-wal`)).toBe(false)
    expect(existsSync(`${store.dbPath}-shm`)).toBe(false)
  })

  it("handles non-finite and excessive day ranges safely without throwing", () => {
    store.applySyncBatch({
      connectionId: "conn-1",
      accounts: [],
      added: [
        {
          transactionId: "tx-range-1",
          connectionId: "conn-1",
          accountId: "acct-1",
          date: "2026-12-04",
          amount: 10,
          isoCurrencyCode: "USD",
          name: "Fixture Shop",
          merchantName: "Fixture Shop",
          category: [],
          pending: false,
          updatedAt: "2026-12-05T18:00:00.000Z",
        },
      ],
      modified: [],
      removedTransactionIds: [],
      nextCursor: "c1",
      syncedAt: "2026-12-05T18:00:00.000Z",
    })

    expect(
      store.queryAccountsAndRecentTransactions({
        days: Number.POSITIVE_INFINITY,
        limit: Number.POSITIVE_INFINITY,
      }).transactions
    ).toHaveLength(1)
    expect(
      store.queryAccountsAndRecentTransactions({
        days: 1_000_000_000,
        nowMs: Date.parse("2026-12-05T19:00:00.000Z"),
      }).transactions
    ).toHaveLength(1)
  })
})
