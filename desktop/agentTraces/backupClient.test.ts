import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { afterEach, describe, expect, it } from "vitest"
import { createDefaultAdapterRegistry } from "./adapters"
import {
  AgentTraceBackupEngine,
  type AgentTraceBackupTransport,
  type CloudBackupSnapshotRecord,
} from "./backupClient"
import { DCB1_MAGIC, generateBackupRootKey } from "./dcb1"

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

class InMemoryZeroKnowledgeRelay implements AgentTraceBackupTransport {
  readonly chunks = new Map<string, Uint8Array>()
  readonly snapshots: CloudBackupSnapshotRecord[] = []

  async checkChunks(chunkIds: readonly string[]) {
    const existing: string[] = []
    const missing: string[] = []
    for (const id of chunkIds) {
      if (this.chunks.has(id)) existing.push(id)
      else missing.push(id)
    }
    return { existing, missing }
  }

  async putChunk(chunkId: string, frame: Uint8Array) {
    // Relay validates outer dcb1 magic only (never has decryption key).
    if (!Buffer.from(frame.subarray(0, 4)).equals(DCB1_MAGIC)) {
      throw new Error("relay rejected non-dcb1 chunk")
    }
    if (this.chunks.has(chunkId)) {
      return { chunkId, sizeBytes: frame.length, deduped: true }
    }
    this.chunks.set(chunkId, new Uint8Array(frame))
    return { chunkId, sizeBytes: frame.length, deduped: false }
  }

  async getChunk(chunkId: string): Promise<Uint8Array> {
    const found = this.chunks.get(chunkId)
    if (!found) throw new Error(`missing chunk ${chunkId}`)
    return new Uint8Array(found)
  }

  async commitSnapshot(input: {
    readonly snapshotId: string
    readonly deviceId: string
    readonly encryptedManifest: string
    readonly chunkIds: readonly string[]
  }): Promise<CloudBackupSnapshotRecord> {
    for (const id of input.chunkIds) {
      if (!this.chunks.has(id)) {
        throw new Error(`snapshot references missing chunk ${id}`)
      }
    }
    const manifestBytes = Buffer.from(input.encryptedManifest, "base64")
    if (!manifestBytes.subarray(0, 4).equals(DCB1_MAGIC)) {
      throw new Error("relay rejected non-dcb1 manifest")
    }
    let totalChunkBytes = 0
    for (const id of input.chunkIds) {
      totalChunkBytes += this.chunks.get(id)?.length ?? 0
    }
    const rec: CloudBackupSnapshotRecord = {
      snapshotId: input.snapshotId,
      deviceId: input.deviceId,
      formatVersion: 1,
      encryptedManifest: input.encryptedManifest,
      manifestBytes: manifestBytes.length,
      chunkCount: input.chunkIds.length,
      totalChunkBytes,
      createdAt: new Date().toISOString(),
    }
    this.snapshots.unshift(rec)
    return rec
  }

  async listSnapshots() {
    return this.snapshots
  }

  async deleteSnapshot(snapshotId: string) {
    const idx = this.snapshots.findIndex((s) => s.snapshotId === snapshotId)
    if (idx >= 0) this.snapshots.splice(idx, 1)
  }

  async getSummary() {
    let liveChunkBytes = 0
    for (const buf of this.chunks.values()) liveChunkBytes += buf.length
    return {
      snapshotCount: this.snapshots.length,
      liveChunkCount: this.chunks.size,
      liveChunkBytes,
      stagedChunkBytes: 0,
    }
  }

  async wipeAll() {
    const deletedSnapshots = this.snapshots.length
    const deletedChunks = this.chunks.size
    this.snapshots.length = 0
    this.chunks.clear()
    return { deletedSnapshots, deletedChunks }
  }
}

describe("AgentTraceBackupEngine end-to-end backup, dedupe, and restore", () => {
  it("encrypts traces client-side, dedupes incremental backups, and restores byte-for-byte", async () => {
    const home = makeTempDir("ditto-trace-home-")
    const restoreDir = makeTempDir("ditto-trace-restore-")

    // Seed synthetic Claude Code JSONL (~64 KB) + OpenCode SQLite DB
    const claudeDir = join(home, ".claude", "projects", "secret-project-alpha")
    mkdirSync(claudeDir, { recursive: true })
    const transcriptPath = join(claudeDir, "session-01.jsonl")
    const turns: string[] = []
    for (let i = 0; i < 400; i++) {
      turns.push(
        JSON.stringify({
          sessionId: "sess-01",
          turn: i,
          role: i % 2 === 0 ? "user" : "assistant",
          content: `Unique engineering conversation turn ${i} discussing FastCDC and secret-project-alpha payload padding ${"x".repeat(120)}`,
        })
      )
    }
    // Include one live-looking credential to verify raw backup vs scrubbed mode.
    turns.push(
      JSON.stringify({
        sessionId: "sess-01",
        role: "user",
        content: "Testing key sk-proj-LiveBackupCredential9876543210",
      })
    )
    const originalTranscript = turns.join("\n") + "\n"
    writeFileSync(transcriptPath, originalTranscript)

    const openCodeDir = join(home, ".local", "share", "opencode")
    mkdirSync(openCodeDir, { recursive: true })
    const openCodeDbPath = join(openCodeDir, "opencode.db")
    const db = new DatabaseSync(openCodeDbPath)
    db.exec("CREATE TABLE part (id TEXT PRIMARY KEY, data TEXT)")
    db.prepare("INSERT INTO part (id, data) VALUES (?, ?)").run(
      "p1",
      "OpenCode database secret content"
    )
    db.close()
    const originalDbBytes = readFileSync(openCodeDbPath)

    const relay = new InMemoryZeroKnowledgeRelay()
    const engine = new AgentTraceBackupEngine(createDefaultAdapterRegistry())
    const brk = generateBackupRootKey()
    const chunkOpts = { minSize: 2048, avgSize: 8192, maxSize: 32768 }

    // 1. Initial backup
    const first = await engine.backupNow({
      userId: "uid-peyton",
      deviceId: "dev_macmini",
      backupRootKey: brk,
      discovery: { homeDir: home, platform: process.platform },
      transport: relay,
      chunkOptions: chunkOpts,
    })

    expect(first.artifactCount).toBe(2)
    expect(first.uploadedChunks).toBeGreaterThan(4)
    expect(first.dedupedChunks).toBe(0)
    expect(first.secretFindingsCount).toBe(1)

    // Verify ZERO plaintext leaks anywhere in relay chunks or snapshot manifests.
    for (const chunkBytes of relay.chunks.values()) {
      const asLatin1 = Buffer.from(chunkBytes).toString("latin1")
      expect(asLatin1).not.toContain("secret-project-alpha")
      expect(asLatin1).not.toContain("LiveBackupCredential")
      expect(asLatin1).not.toContain("OpenCode database secret content")
    }
    const rawManifestB64 = relay.snapshots[0]?.encryptedManifest ?? ""
    const rawManifestText = Buffer.from(rawManifestB64, "base64").toString(
      "latin1"
    )
    expect(rawManifestText).not.toContain("secret-project-alpha")
    expect(rawManifestText).not.toContain("opencode.db")

    // 2. Append 5 turns to Claude transcript -> incremental backup reuses most chunks!
    const appendedTranscript =
      originalTranscript +
      JSON.stringify({
        sessionId: "sess-01",
        role: "user",
        content: "Follow-up turn appended after first backup",
      }) +
      "\n"
    writeFileSync(transcriptPath, appendedTranscript)

    const second = await engine.backupNow({
      userId: "uid-peyton",
      deviceId: "dev_macmini",
      backupRootKey: brk,
      discovery: { homeDir: home, platform: process.platform },
      transport: relay,
      chunkOptions: chunkOpts,
    })

    expect(second.dedupedChunks).toBeGreaterThan(0)
    expect(second.uploadedChunks).toBeLessThan(first.uploadedChunks)

    // 3. Restore latest snapshot and confirm byte-for-byte equality!
    const latestSnapshot = (await relay.listSnapshots())[0]!
    const restored = await engine.restoreSnapshot({
      userId: "uid-peyton",
      backupRootKey: brk,
      snapshot: latestSnapshot,
      transport: relay,
      targetDir: restoreDir,
    })

    expect(restored).toHaveLength(2)
    const restoredTranscript = restored.find((r) =>
      r.relativeKey.endsWith("session-01.jsonl")
    )!
    const restoredDb = restored.find((r) =>
      r.relativeKey.endsWith("opencode.db")
    )!
    expect(readFileSync(restoredTranscript.outputPath, "utf8")).toBe(
      appendedTranscript
    )
    expect(readFileSync(restoredDb.outputPath).equals(originalDbBytes)).toBe(
      true
    )

    // 4. Optional scrubSecretsBeforeBackup=true scrubs text artifacts before chunking.
    const scrubRestoreDir = makeTempDir("ditto-trace-restore-scrub-")
    const scrubbedRun = await engine.backupNow({
      userId: "uid-peyton",
      deviceId: "dev_macmini",
      backupRootKey: brk,
      discovery: { homeDir: home, platform: process.platform },
      transport: relay,
      chunkOptions: chunkOpts,
      scrubSecretsBeforeBackup: true,
    })
    expect(scrubbedRun.scrubbedSecrets).toBe(true)
    const scrubbedSnap = (await relay.listSnapshots())[0]!
    const scrubbedRestored = await engine.restoreSnapshot({
      userId: "uid-peyton",
      backupRootKey: brk,
      snapshot: scrubbedSnap,
      transport: relay,
      targetDir: scrubRestoreDir,
    })
    const scrubbedFile = scrubbedRestored.find((r) =>
      r.relativeKey.endsWith("session-01.jsonl")
    )!
    const scrubbedText = readFileSync(scrubbedFile.outputPath, "utf8")
    expect(scrubbedText).not.toContain("LiveBackupCredential")
    expect(scrubbedText).toContain("[REDACTED:OPENAI_OR_ANTHROPIC_KEY]")

    // 5. Restore refuses symlinked directories/files inside targetDir.
    const symlinkRestoreDir = makeTempDir("ditto-trace-restore-symlink-")
    const outsideDir = makeTempDir("ditto-trace-outside-")
    symlinkSync(outsideDir, join(symlinkRestoreDir, "claude_code"))
    await expect(
      engine.restoreSnapshot({
        userId: "uid-peyton",
        backupRootKey: brk,
        snapshot: latestSnapshot,
        transport: relay,
        targetDir: symlinkRestoreDir,
      })
    ).rejects.toThrow(/symlink/i)
  })
})
