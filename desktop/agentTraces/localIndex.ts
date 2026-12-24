/**
 * AES-256-GCM encrypted local SQLite search index for Ditto Desktop's
 * discovered coding-agent traces (DITTO-3929, Mode A Sovereign Local).
 *
 * Security invariants:
 * - Lives strictly inside the user's device app-data directory (`0o700` dir,
 *   `0o600` file, refusing symlinks).
 * - Mandatory secret redaction: every record passes through
 *   `scanAndRedactSecrets` BEFORE serialization and encryption. Raw secrets
 *   never enter the local index.
 * - Every record payload is encrypted with AES-256-GCM under the 32-byte index
 *   DEK sealed in OS Keychain (`AgentTraceVault`), with a fresh 96-bit IV per
 *   write and AAD bound to `agent_trace_records:<recordId>`. Zero trace text,
 *   file paths, or project names appear in plaintext on disk.
 * - Records that tripped the secret scanner are tagged `donation_quarantined=1`
 *   locally so future DITTO-2969 opt-in donation pipelines exclude them.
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
import { scanAndRedactSecrets } from "./secretScanner"
import type {
  AgentTraceHarnessId,
  ExtractedTraceRecord,
  SecretCategory,
} from "./types"

export const AGENT_TRACE_INDEX_DB_FILE = "agent-traces.sqlite"

export interface IndexedTraceRecord {
  readonly recordId: string
  readonly adapterId: AgentTraceHarnessId
  readonly sourceRelativeKey: string
  readonly sessionId: string
  readonly role: "user" | "assistant" | "system" | "tool" | "memory"
  readonly timestampMs: number
  readonly projectHint?: string
  /** Always secret-redacted text. */
  readonly redactedText: string
  readonly toolNames?: readonly string[]
  readonly secretFindingCount: number
  readonly secretCategories: readonly SecretCategory[]
  readonly donationQuarantined: boolean
}

export interface AgentTraceIndexUpsertSummary {
  readonly indexedCount: number
  readonly quarantinedCount: number
  readonly totalRedactedSecrets: number
  readonly countsByCategory: Readonly<Partial<Record<SecretCategory, number>>>
}

export const DEFAULT_MAX_SEARCH_SCAN_ROWS = 5_000

export interface AgentTraceSearchOptions {
  readonly query?: string
  readonly adapterId?: string
  readonly limit?: number
  readonly includeQuarantined?: boolean
  /** Caps synchronous candidate rows scanned per search call (default 5,000). */
  readonly maxScanRows?: number
}

export interface AgentTraceIndexStats {
  readonly totalRecords: number
  readonly quarantinedRecords: number
  readonly totalRedactedSecrets: number
  readonly byAdapter: Readonly<Record<string, number>>
}

function assertNotSymlink(targetPath: string): void {
  try {
    if (lstatSync(targetPath).isSymbolicLink()) {
      throw new Error("Refusing symlink in agent trace local index path")
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return
    throw error
  }
}

function sealRecordPayload(
  dek: Buffer,
  recordId: string,
  payload: IndexedTraceRecord
): Buffer {
  const iv = randomBytes(12)
  const cipher = createCipheriv("aes-256-gcm", dek, iv)
  cipher.setAAD(Buffer.from(`agent_trace_records:${recordId}`, "utf8"))
  const plaintext = Buffer.from(JSON.stringify(payload), "utf8")
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()])
  const tag = cipher.getAuthTag()
  return Buffer.concat([iv, tag, ciphertext])
}

function openRecordPayload(
  dek: Buffer,
  recordId: string,
  sealed: Uint8Array
): IndexedTraceRecord {
  const buf = Buffer.from(sealed.buffer, sealed.byteOffset, sealed.byteLength)
  if (buf.length < 28) {
    throw new Error("Corrupted sealed trace index record")
  }
  const iv = buf.subarray(0, 12)
  const tag = buf.subarray(12, 28)
  const ciphertext = buf.subarray(28)
  const decipher = createDecipheriv("aes-256-gcm", dek, iv)
  decipher.setAAD(Buffer.from(`agent_trace_records:${recordId}`, "utf8"))
  decipher.setAuthTag(tag)
  const plaintext = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ])
  return JSON.parse(plaintext.toString("utf8")) as IndexedTraceRecord
}

export class AgentTraceLocalIndex {
  readonly dbPath: string
  private db: DatabaseSync | null = null
  private readonly dek: Buffer

  constructor(dirPath: string, dek: Buffer) {
    if (dek.length !== 32) {
      throw new Error("AgentTraceLocalIndex requires a 32-byte DEK")
    }
    assertNotSymlink(dirPath)
    mkdirSync(dirPath, { recursive: true, mode: 0o700 })
    try {
      chmodSync(dirPath, 0o700)
    } catch {
      // Windows ignores POSIX chmod.
    }
    this.dbPath = join(dirPath, AGENT_TRACE_INDEX_DB_FILE)
    assertNotSymlink(this.dbPath)
    this.dek = Buffer.from(dek)
    this.open()
  }

  private open(): DatabaseSync {
    if (this.db) return this.db
    assertNotSymlink(this.dbPath)
    const db = new DatabaseSync(this.dbPath)
    try {
      chmodSync(this.dbPath, 0o600)
    } catch {
      // Ignore on non-POSIX platforms.
    }
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA secure_delete = ON;
      CREATE TABLE IF NOT EXISTS agent_trace_records (
        record_id TEXT PRIMARY KEY,
        adapter_id TEXT NOT NULL,
        session_hash TEXT NOT NULL,
        timestamp_ms INTEGER NOT NULL,
        secret_finding_count INTEGER NOT NULL DEFAULT 0,
        donation_quarantined INTEGER NOT NULL DEFAULT 0,
        payload_blob BLOB NOT NULL,
        updated_at_ms INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS ix_agent_trace_records_adapter_ts
        ON agent_trace_records (adapter_id, timestamp_ms DESC);
      CREATE INDEX IF NOT EXISTS ix_agent_trace_records_ts
        ON agent_trace_records (timestamp_ms DESC);
    `)
    this.db = db
    return db
  }

  upsertRecords(
    records: readonly ExtractedTraceRecord[],
    nowMs = Date.now()
  ): AgentTraceIndexUpsertSummary {
    const db = this.open()
    const stmt = db.prepare(`
      INSERT INTO agent_trace_records (
        record_id,
        adapter_id,
        session_hash,
        timestamp_ms,
        secret_finding_count,
        donation_quarantined,
        payload_blob,
        updated_at_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (record_id) DO UPDATE SET
        adapter_id = excluded.adapter_id,
        session_hash = excluded.session_hash,
        timestamp_ms = excluded.timestamp_ms,
        secret_finding_count = excluded.secret_finding_count,
        donation_quarantined = excluded.donation_quarantined,
        payload_blob = excluded.payload_blob,
        updated_at_ms = excluded.updated_at_ms
    `)

    let indexedCount = 0
    let quarantinedCount = 0
    let totalRedactedSecrets = 0
    const countsByCategory: Partial<Record<SecretCategory, number>> = {}

    db.exec("BEGIN IMMEDIATE")
    try {
      for (const rec of records) {
        const scan = scanAndRedactSecrets(rec.text)
        const categories = Object.keys(
          scan.countsByCategory
        ) as SecretCategory[]
        for (const cat of categories) {
          countsByCategory[cat] =
            (countsByCategory[cat] ?? 0) + (scan.countsByCategory[cat] ?? 0)
        }
        totalRedactedSecrets += scan.findingCount
        if (scan.donationQuarantined) quarantinedCount++

        const indexed: IndexedTraceRecord = {
          recordId: rec.recordId,
          adapterId: rec.adapterId,
          sourceRelativeKey: rec.sourceRelativeKey,
          sessionId: rec.sessionId,
          role: rec.role,
          timestampMs: rec.timestampMs,
          ...(rec.projectHint ? { projectHint: rec.projectHint } : {}),
          redactedText: scan.redactedText,
          ...(rec.toolNames && rec.toolNames.length > 0
            ? { toolNames: rec.toolNames }
            : {}),
          secretFindingCount: scan.findingCount,
          secretCategories: categories,
          donationQuarantined: scan.donationQuarantined,
        }

        const sessionHash = createHmac("sha256", this.dek)
          .update(`session:${rec.adapterId}:${rec.sessionId}`)
          .digest("hex")
          .slice(0, 32)
        const sealed = sealRecordPayload(this.dek, rec.recordId, indexed)
        stmt.run(
          rec.recordId,
          rec.adapterId,
          sessionHash,
          rec.timestampMs,
          scan.findingCount,
          scan.donationQuarantined ? 1 : 0,
          sealed,
          nowMs
        )
        indexedCount++
      }
      db.exec("COMMIT")
    } catch (error) {
      db.exec("ROLLBACK")
      throw error
    }

    return {
      indexedCount,
      quarantinedCount,
      totalRedactedSecrets,
      countsByCategory,
    }
  }

  search(options: AgentTraceSearchOptions = {}): readonly IndexedTraceRecord[] {
    const db = this.open()
    const limit = Math.max(1, Math.min(options.limit ?? 50, 200))
    const includeQuarantined = options.includeQuarantined ?? true
    const queryTerms = (options.query ?? "")
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean)

    const baseClauses: string[] = []
    const baseParams: Array<string | number> = []
    if (options.adapterId) {
      baseClauses.push("adapter_id = ?")
      baseParams.push(options.adapterId)
    }
    if (!includeQuarantined) {
      baseClauses.push("donation_quarantined = 0")
    }

    const pageSize = queryTerms.length > 0 ? 500 : limit
    const maxScanRows = Math.max(
      limit,
      Math.min(options.maxScanRows ?? DEFAULT_MAX_SEARCH_SCAN_ROWS, 50_000)
    )
    const matches: IndexedTraceRecord[] = []
    let scannedRows = 0
    let cursorTs: number | null = null
    let cursorId: string | null = null

    while (matches.length < limit && scannedRows < maxScanRows) {
      const remainingBudget = maxScanRows - scannedRows
      const fetchLimit = Math.min(pageSize, remainingBudget)
      const clauses = [...baseClauses]
      const params: Array<string | number> = [...baseParams]
      if (cursorTs !== null && cursorId !== null) {
        clauses.push(
          "(timestamp_ms < ? OR (timestamp_ms = ? AND record_id < ?))"
        )
        params.push(cursorTs, cursorTs, cursorId)
      }
      const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : ""
      const rows = db
        .prepare(
          `SELECT record_id, timestamp_ms, payload_blob FROM agent_trace_records ${where} ORDER BY timestamp_ms DESC, record_id DESC LIMIT ?`
        )
        .all(...params, fetchLimit) as Array<{
        record_id: string
        timestamp_ms: number
        payload_blob: Uint8Array
      }>

      if (rows.length === 0) break
      scannedRows += rows.length

      for (const row of rows) {
        cursorTs = row.timestamp_ms
        cursorId = row.record_id
        let record: IndexedTraceRecord
        try {
          record = openRecordPayload(this.dek, row.record_id, row.payload_blob)
        } catch {
          // Skip corrupt or tampered row rather than aborting healthy results.
          continue
        }
        if (queryTerms.length === 0) {
          matches.push(record)
          if (matches.length >= limit) break
          continue
        }
        const haystack = [
          record.redactedText,
          record.projectHint ?? "",
          record.sourceRelativeKey,
          record.sessionId,
          ...(record.toolNames ?? []),
        ]
          .join("\n")
          .toLowerCase()
        if (queryTerms.every((term) => haystack.includes(term))) {
          matches.push(record)
          if (matches.length >= limit) break
        }
      }

      if (rows.length < fetchLimit) break
    }
    return matches
  }

  getStats(): AgentTraceIndexStats {
    const db = this.open()
    const totals = db
      .prepare(
        `SELECT COUNT(*) AS total,
                COALESCE(SUM(donation_quarantined), 0) AS quarantined,
                COALESCE(SUM(secret_finding_count), 0) AS secrets
         FROM agent_trace_records`
      )
      .get() as { total: number; quarantined: number; secrets: number }
    const groups = db
      .prepare(
        `SELECT adapter_id, COUNT(*) AS cnt FROM agent_trace_records GROUP BY adapter_id`
      )
      .all() as Array<{ adapter_id: string; cnt: number }>
    const byAdapter: Record<string, number> = {}
    for (const g of groups) {
      byAdapter[g.adapter_id] = Number(g.cnt)
    }
    return {
      totalRecords: Number(totals.total ?? 0),
      quarantinedRecords: Number(totals.quarantined ?? 0),
      totalRedactedSecrets: Number(totals.secrets ?? 0),
      byAdapter,
    }
  }

  close(): void {
    if (!this.db) return
    try {
      this.db.close()
    } finally {
      this.db = null
    }
  }

  destroyAll(): void {
    this.close()
    for (const suffix of ["", "-wal", "-shm"]) {
      const candidate = `${this.dbPath}${suffix}`
      try {
        rmSync(candidate, { force: true })
      } catch (error) {
        if (suffix !== "") continue
        if ((error as NodeJS.ErrnoException)?.code === "ENOENT") continue
        throw error
      }
    }
  }
}
