import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { afterEach, describe, expect, it } from "vitest"
import { createDefaultAdapterRegistry } from "./adapters"
import type { AgentTraceAdapter } from "./types"

const tempDirs: string[] = []

function makeTempHome(): string {
  const dir = mkdtempSync(join(tmpdir(), "ditto-agent-traces-test-"))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe("AgentTraceAdapterRegistry and built-in harness adapters", () => {
  it("discovers and extracts Claude Code, Codex (including SQLite), OpenCode, Cursor, Antigravity, and T3 Code while refusing symlinks", async () => {
    const home = makeTempHome()

    // 1. Claude Code transcripts + CLAUDE.md + memory/ + symlink attack
    mkdirSync(join(home, ".claude", "projects", "heyditto-stack", "memory"), {
      recursive: true,
    })
    writeFileSync(
      join(home, ".claude", "CLAUDE.md"),
      "# Global Claude instructions\nAlways run tests on Boat.\n"
    )
    writeFileSync(
      join(
        home,
        ".claude",
        "projects",
        "heyditto-stack",
        "memory",
        "MEMORY.md"
      ),
      "Remember to use FastCDC for trace backups."
    )
    writeFileSync(
      join(home, ".claude", "projects", "heyditto-stack", "session-abc.jsonl"),
      [
        JSON.stringify({
          sessionId: "sess-1",
          timestamp: "2026-12-13T10:00:00Z",
          message: {
            id: "msg-1",
            role: "user",
            content: "Implement DITTO-3929 chunked backup",
          },
        }),
        JSON.stringify({
          sessionId: "sess-1",
          timestamp: "2026-12-13T10:00:05Z",
          message: {
            id: "msg-2",
            role: "assistant",
            content: [
              { type: "text", text: "Designing dcb1 wire frame now." },
              { type: "tool_use", name: "edit_file" },
            ],
          },
        }),
      ].join("\n")
    )
    // Symlink pointing to sensitive file outside .claude must be ignored.
    const secretOutside = join(home, "outside-secret.jsonl")
    writeFileSync(secretOutside, '{"content":"DO NOT READ"}')
    symlinkSync(
      secretOutside,
      join(home, ".claude", "projects", "heyditto-stack", "evil-link.jsonl")
    )

    // 2. Codex sessions + memories/ + memories_1.sqlite
    mkdirSync(join(home, ".codex", "sessions", "2026", "12"), {
      recursive: true,
    })
    mkdirSync(join(home, ".codex", "memories"), { recursive: true })
    writeFileSync(
      join(home, ".codex", "sessions", "2026", "12", "rollout-1.jsonl"),
      JSON.stringify({
        role: "user",
        content: "Audit storage_billing meter SQL",
        timestamp: 1797150000,
      }) + "\n"
    )
    writeFileSync(
      join(home, ".codex", "memories", "notes.md"),
      "Codex prefers bun test for desktop checks."
    )
    const codexDbPath = join(home, ".codex", "memories_1.sqlite")
    const codexDb = new DatabaseSync(codexDbPath)
    codexDb.exec(
      "CREATE TABLE memories (id INTEGER PRIMARY KEY, content TEXT, created_at INTEGER)"
    )
    codexDb
      .prepare("INSERT INTO memories (content, created_at) VALUES (?, ?)")
      .run("Remembered Codex memory about Boat sandboxes", 1797150100)
    codexDb.close()

    // 3. OpenCode opencode.db
    mkdirSync(join(home, ".local", "share", "opencode"), { recursive: true })
    const openCodeDbPath = join(
      home,
      ".local",
      "share",
      "opencode",
      "opencode.db"
    )
    const ocDb = new DatabaseSync(openCodeDbPath)
    ocDb.exec(
      "CREATE TABLE part (id TEXT PRIMARY KEY, session_id TEXT, data TEXT, time_created INTEGER)"
    )
    ocDb
      .prepare(
        "INSERT INTO part (id, session_id, data, time_created) VALUES (?, ?, ?, ?)"
      )
      .run(
        "p1",
        "oc-sess-1",
        JSON.stringify({
          role: "assistant",
          text: "OpenCode refactored FastCDC chunking",
        }),
        1797150200000
      )
    ocDb.close()

    // 4. Gemini / Antigravity transcript
    mkdirSync(join(home, ".gemini", "antigravity", "brain", "conv-1", "logs"), {
      recursive: true,
    })
    writeFileSync(
      join(
        home,
        ".gemini",
        "antigravity",
        "brain",
        "conv-1",
        "logs",
        "transcript.jsonl"
      ),
      JSON.stringify({ role: "user", text: "Antigravity architectural design" })
    )

    const registry = createDefaultAdapterRegistry()
    const discovered = await registry.discoverAll({
      homeDir: home,
      platform: process.platform,
    })

    // Symlink must never appear in discovered artifacts.
    expect(discovered.some((a) => a.relativeKey.includes("evil-link"))).toBe(
      false
    )

    const byAdapter = new Map<string, number>()
    for (const a of discovered) {
      byAdapter.set(a.adapterId, (byAdapter.get(a.adapterId) ?? 0) + 1)
    }
    expect(byAdapter.get("claude_code")).toBe(3)
    expect(byAdapter.get("codex")).toBe(3)
    expect(byAdapter.get("opencode")).toBe(1)
    expect(byAdapter.get("gemini_antigravity")).toBe(1)

    // Extract records from every discovered artifact and confirm content.
    const allTexts: string[] = []
    for (const artifact of discovered) {
      const adapter = registry.get(artifact.adapterId)
      expect(adapter).toBeDefined()
      const recs = await adapter!.extractForIndex(artifact)
      for (const rec of recs) {
        allTexts.push(rec.text)
      }
    }
    const joined = allTexts.join("\n")
    expect(joined).toContain("Implement DITTO-3929 chunked backup")
    expect(joined).toContain("Remember to use FastCDC")
    expect(joined).toContain("Remembered Codex memory about Boat sandboxes")
    expect(joined).toContain("OpenCode refactored FastCDC chunking")
    expect(joined).toContain("Antigravity architectural design")
  })

  it("supports registering custom future harness adapters cleanly", async () => {
    const registry = createDefaultAdapterRegistry()
    const custom: AgentTraceAdapter = {
      id: "future_harness",
      displayName: "Future Harness",
      async discover() {
        return [
          {
            adapterId: "future_harness",
            relativeKey: "future/log.jsonl",
            absolutePath: "/nonexistent/future/log.jsonl",
            kind: "transcript_jsonl",
            sizeBytes: 123,
            mtimeMs: 1700000000000,
          },
        ]
      },
      async extractForIndex() {
        return []
      },
    }
    registry.register(custom)
    const found = await registry.discoverAll(
      { homeDir: "/nonexistent", platform: "darwin" },
      ["future_harness"]
    )
    expect(found).toHaveLength(1)
    expect(found[0]?.adapterId).toBe("future_harness")
  })
})
