import { randomBytes } from "node:crypto"
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { AgentTraceLocalIndex } from "./localIndex"

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "ditto-trace-index-test-"))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe("AgentTraceLocalIndex", () => {
  it("mandatorily redacts secrets before indexing, encrypts payloads at rest, and supports local search", () => {
    const dir = makeTempDir()
    const dek = randomBytes(32)
    const index = new AgentTraceLocalIndex(dir, dek)

    const summary = index.upsertRecords([
      {
        recordId: "rec-secret",
        adapterId: "claude_code",
        sourceRelativeKey: "claude/projects/my-secret-repo/s1.jsonl",
        sessionId: "s1",
        role: "user",
        timestampMs: 1797150000000,
        projectHint: "my-secret-repo",
        text: "Deployed with OPENAI_API_KEY=sk-proj-VerySecretToken1234567890 and ghp_SecretPatToken1234567890abcdef",
      },
      {
        recordId: "rec-clean",
        adapterId: "opencode",
        sourceRelativeKey: "opencode/opencode.db",
        sessionId: "s2",
        role: "assistant",
        timestampMs: 1797150050000,
        text: "Refactored FastCDC Gear hash table for chunked backups",
      },
    ])

    expect(summary.indexedCount).toBe(2)
    expect(summary.quarantinedCount).toBe(1)
    expect(summary.totalRedactedSecrets).toBeGreaterThanOrEqual(2)

    // Search returns redacted text and marks quarantined records.
    const all = index.search({ query: "Deployed" })
    expect(all).toHaveLength(1)
    expect(all[0]?.redactedText).not.toContain("sk-proj-VerySecretToken")
    expect(all[0]?.redactedText).not.toContain("ghp_SecretPatToken")
    expect(all[0]?.donationQuarantined).toBe(true)

    // Donation-eligible filter excludes quarantined records.
    const cleanOnly = index.search({ includeQuarantined: false })
    expect(cleanOnly).toHaveLength(1)
    expect(cleanOnly[0]?.recordId).toBe("rec-clean")

    // Adapter filter works.
    const ocOnly = index.search({ adapterId: "opencode", query: "FastCDC" })
    expect(ocOnly).toHaveLength(1)
    expect(ocOnly[0]?.adapterId).toBe("opencode")

    const stats = index.getStats()
    expect(stats.totalRecords).toBe(2)
    expect(stats.quarantinedRecords).toBe(1)
    expect(stats.byAdapter.claude_code).toBe(1)
    expect(stats.byAdapter.opencode).toBe(1)

    // Verify zero plaintext appears on disk in the encrypted SQLite file.
    index.close()
    const rawDbBytes = readFileSync(index.dbPath).toString("latin1")
    expect(rawDbBytes).not.toContain("VerySecretToken")
    expect(rawDbBytes).not.toContain("my-secret-repo")
    expect(rawDbBytes).not.toContain("Refactored FastCDC Gear hash")

    // destroyAll wipes DB cleanly.
    index.destroyAll()
    expect(existsSync(index.dbPath)).toBe(false)
  })
})
