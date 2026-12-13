/**
 * Pluggable local discovery & text extraction adapters for coding-agent traces
 * (DITTO-3929).
 *
 * Security invariants:
 * - Strictly read-only access to local harness files and SQLite databases
 *   (`readOnly: true`, never creating WAL/SHM sidecars or mutating source files).
 * - Refuses symlinks at every directory and file hop (`lstatSync().isSymbolicLink()`)
 *   so crafted repo symlinks cannot trick Ditto Desktop into backing up `/etc`
 *   or `~/.ssh`.
 * - Bounds depth, file count, and per-file size so runaway directories never
 *   OOM Desktop.
 */
import { createHash } from "node:crypto"
import {
  closeSync,
  existsSync,
  fstatSync,
  lstatSync,
  openSync,
  readdirSync,
  readSync,
} from "node:fs"
import { basename, extname, join, relative, sep } from "node:path"
import { DatabaseSync } from "node:sqlite"
import type {
  AgentTraceAdapter,
  AgentTraceArtifactKind,
  AgentTraceHarnessId,
  DiscoveredTraceArtifact,
  DiscoveryContext,
  ExtractedTraceRecord,
} from "./types"

const DEFAULT_MAX_FILES_PER_ADAPTER = 2_000
const DEFAULT_MAX_FILE_BYTES = 2 * 1024 * 1024 * 1024 // 2 GiB (covers 1.4 GB opencode.db)
const DEFAULT_MAX_DEPTH = 8
const DEFAULT_MAX_RECORDS_PER_ARTIFACT = 500
const DEFAULT_MAX_CHARS_PER_RECORD = 8_000
const MAX_TEXT_READ_BYTES = 16 * 1024 * 1024 // 16 MiB cap for in-memory text extraction

function toPosixRelative(rootDir: string, fullPath: string): string {
  const rel = relative(rootDir, fullPath)
  return rel.split(sep).join("/")
}

function stableRecordId(
  adapterId: string,
  sourceRelativeKey: string,
  key: string
): string {
  return createHash("sha256")
    .update(`${adapterId}\0${sourceRelativeKey}\0${key}`)
    .digest("hex")
    .slice(0, 32)
}

function truncateText(text: string, maxChars: number): string {
  const trimmed = text.trim()
  if (trimmed.length <= maxChars) return trimmed
  return trimmed.slice(0, maxChars)
}

function safeLstat(targetPath: string) {
  try {
    return lstatSync(targetPath)
  } catch {
    return null
  }
}

interface WalkOptions {
  readonly adapterId: AgentTraceHarnessId
  readonly rootDir: string
  readonly keyPrefix: string
  readonly maxFiles: number
  readonly maxFileBytes: number
  readonly maxDepth: number
  readonly classify: (
    fullPath: string,
    relPath: string
  ) => {
    readonly kind: AgentTraceArtifactKind
    readonly projectHint?: string
  } | null
}

function walkSafe(options: WalkOptions): DiscoveredTraceArtifact[] {
  const rootStat = safeLstat(options.rootDir)
  if (!rootStat || rootStat.isSymbolicLink()) return []

  const results: DiscoveredTraceArtifact[] = []

  if (rootStat.isFile()) {
    const rel = basename(options.rootDir)
    const classified = options.classify(options.rootDir, rel)
    if (
      classified &&
      rootStat.size > 0 &&
      rootStat.size <= options.maxFileBytes
    ) {
      results.push({
        adapterId: options.adapterId,
        relativeKey: `${options.keyPrefix}/${rel}`,
        absolutePath: options.rootDir,
        kind: classified.kind,
        sizeBytes: rootStat.size,
        mtimeMs: Math.floor(rootStat.mtimeMs),
        ...(classified.projectHint
          ? { projectHint: classified.projectHint }
          : {}),
      })
    }
    return results
  }

  if (!rootStat.isDirectory()) return []

  const stack: Array<{ readonly dir: string; readonly depth: number }> = [
    { dir: options.rootDir, depth: 0 },
  ]

  while (stack.length > 0 && results.length < options.maxFiles) {
    const current = stack.pop()
    if (!current) break
    let entries: string[]
    try {
      entries = readdirSync(current.dir).sort()
    } catch {
      continue
    }

    for (const name of entries) {
      if (results.length >= options.maxFiles) break
      // Skip SQLite journal/WAL/SHM sidecars and temp files.
      if (
        name.endsWith("-wal") ||
        name.endsWith("-shm") ||
        name.endsWith("-journal") ||
        name.startsWith(".tmp")
      ) {
        continue
      }
      const fullPath = join(current.dir, name)
      const stat = safeLstat(fullPath)
      if (!stat || stat.isSymbolicLink()) continue

      if (stat.isDirectory()) {
        if (current.depth < options.maxDepth) {
          stack.push({ dir: fullPath, depth: current.depth + 1 })
        }
        continue
      }
      if (!stat.isFile()) continue
      if (stat.size <= 0 || stat.size > options.maxFileBytes) continue

      const relPath = toPosixRelative(options.rootDir, fullPath)
      const classified = options.classify(fullPath, relPath)
      if (!classified) continue

      results.push({
        adapterId: options.adapterId,
        relativeKey: `${options.keyPrefix}/${relPath}`,
        absolutePath: fullPath,
        kind: classified.kind,
        sizeBytes: stat.size,
        mtimeMs: Math.floor(stat.mtimeMs),
        ...(classified.projectHint
          ? { projectHint: classified.projectHint }
          : {}),
      })
    }
  }

  results.sort((a, b) => a.relativeKey.localeCompare(b.relativeKey))
  return results
}

function readBoundedText(filePath: string): string | null {
  const stat = safeLstat(filePath)
  if (!stat || stat.isSymbolicLink() || !stat.isFile()) return null
  if (stat.size <= 0) return null

  const fd = openSync(filePath, "r")
  try {
    const fstat = fstatSync(fd)
    if (!fstat.isFile() || fstat.size <= 0) return null
    const toRead = Math.min(fstat.size, MAX_TEXT_READ_BYTES)
    const startOffset = fstat.size - toRead
    const buf = Buffer.allocUnsafe(toRead)
    let totalRead = 0
    while (totalRead < toRead) {
      const n = readSync(
        fd,
        buf,
        totalRead,
        toRead - totalRead,
        startOffset + totalRead
      )
      if (n <= 0) break
      totalRead += n
    }
    const text = buf.subarray(0, totalRead).toString("utf8")
    if (startOffset > 0) {
      // Drop leading partial UTF-8 line when tailing an oversized transcript.
      const firstNewline = text.indexOf("\n")
      return firstNewline >= 0 ? text.slice(firstNewline + 1) : text
    }
    return text
  } finally {
    closeSync(fd)
  }
}

function extractTextFromContent(content: unknown): {
  readonly text: string
  readonly toolNames: readonly string[]
} {
  if (typeof content === "string") {
    return { text: content, toolNames: [] }
  }
  if (!Array.isArray(content)) {
    return { text: "", toolNames: [] }
  }
  const parts: string[] = []
  const tools = new Set<string>()
  for (const item of content) {
    if (typeof item === "string") {
      parts.push(item)
      continue
    }
    if (!item || typeof item !== "object") continue
    const obj = item as Record<string, unknown>
    if (typeof obj.text === "string" && obj.text.trim()) {
      parts.push(obj.text)
    } else if (typeof obj.thinking === "string" && obj.thinking.trim()) {
      parts.push(obj.thinking)
    } else if (typeof obj.content === "string" && obj.content.trim()) {
      parts.push(obj.content)
    }
    if (
      (obj.type === "tool_use" || obj.type === "function_call") &&
      typeof obj.name === "string" &&
      obj.name.trim()
    ) {
      tools.add(obj.name.trim())
    }
  }
  return {
    text: parts.join("\n").trim(),
    toolNames: [...tools].sort(),
  }
}

function parseTimestampMs(raw: unknown, fallbackMs: number): number {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    // Handle Unix seconds vs milliseconds.
    return raw < 1e12 ? Math.floor(raw * 1000) : Math.floor(raw)
  }
  if (typeof raw === "string" && raw.trim()) {
    const parsed = Date.parse(raw)
    if (Number.isFinite(parsed)) return parsed
  }
  return fallbackMs
}

function normalizeRole(
  raw: unknown
): "user" | "assistant" | "system" | "tool" | "memory" {
  const s = typeof raw === "string" ? raw.toLowerCase() : ""
  if (s === "user" || s === "human") return "user"
  if (s === "assistant" || s === "model") return "assistant"
  if (s === "tool" || s === "tool_result") return "tool"
  if (s === "memory") return "memory"
  return "system"
}

function extractMarkdownMemory(
  artifact: DiscoveredTraceArtifact,
  maxChars: number
): readonly ExtractedTraceRecord[] {
  const raw = readBoundedText(artifact.absolutePath)
  if (!raw || !raw.trim()) return []
  return [
    {
      recordId: stableRecordId(
        artifact.adapterId,
        artifact.relativeKey,
        "markdown:0"
      ),
      adapterId: artifact.adapterId,
      sourceRelativeKey: artifact.relativeKey,
      sessionId: basename(artifact.relativeKey),
      role: "memory",
      timestampMs: artifact.mtimeMs,
      ...(artifact.projectHint ? { projectHint: artifact.projectHint } : {}),
      text: truncateText(raw, maxChars),
    },
  ]
}

function extractGenericJsonl(
  artifact: DiscoveredTraceArtifact,
  maxRecords: number,
  maxChars: number
): readonly ExtractedTraceRecord[] {
  const raw = readBoundedText(artifact.absolutePath)
  if (!raw) return []

  const byKey = new Map<string, ExtractedTraceRecord>()
  const lines = raw.split("\n")
  let lineIndex = 0

  for (const line of lines) {
    lineIndex++
    const trimmed = line.trim()
    if (!trimmed) continue
    let parsed: Record<string, unknown>
    try {
      const value = JSON.parse(trimmed) as unknown
      if (!value || typeof value !== "object" || Array.isArray(value)) continue
      parsed = value as Record<string, unknown>
    } catch {
      continue
    }

    const messageObj =
      parsed.message && typeof parsed.message === "object"
        ? (parsed.message as Record<string, unknown>)
        : null
    const payloadObj =
      parsed.payload && typeof parsed.payload === "object"
        ? (parsed.payload as Record<string, unknown>)
        : null

    const roleRaw =
      messageObj?.role ??
      payloadObj?.role ??
      parsed.role ??
      parsed.type ??
      "system"
    const contentSource =
      messageObj?.content ??
      payloadObj?.content ??
      parsed.content ??
      parsed.text ??
      parsed.prompt ??
      payloadObj?.text ??
      payloadObj?.message
    const { text, toolNames } = extractTextFromContent(contentSource)
    if (!text && toolNames.length === 0) continue

    const sessionId =
      (typeof parsed.sessionId === "string" && parsed.sessionId) ||
      (typeof parsed.session_id === "string" && parsed.session_id) ||
      (typeof payloadObj?.session_id === "string" && payloadObj.session_id) ||
      basename(artifact.relativeKey, extname(artifact.relativeKey))

    // Dedupe streamed Claude Code records sharing the same `message.id` so we
    // keep the richest/final record per API turn.
    const dedupeKey =
      (typeof messageObj?.id === "string" && `msg:${messageObj.id}`) ||
      (typeof parsed.uuid === "string" && `uuid:${parsed.uuid}`) ||
      `line:${lineIndex}`

    const existing = byKey.get(dedupeKey)
    const combinedText =
      existing && existing.text.length >= text.length ? existing.text : text
    const mergedTools = existing?.toolNames
      ? [...new Set([...existing.toolNames, ...toolNames])].sort()
      : toolNames

    const timestampMs = parseTimestampMs(
      parsed.timestamp ?? parsed.created_at ?? payloadObj?.timestamp,
      artifact.mtimeMs
    )

    byKey.set(dedupeKey, {
      recordId: stableRecordId(
        artifact.adapterId,
        artifact.relativeKey,
        dedupeKey
      ),
      adapterId: artifact.adapterId,
      sourceRelativeKey: artifact.relativeKey,
      sessionId,
      role: normalizeRole(roleRaw),
      timestampMs,
      ...(artifact.projectHint ? { projectHint: artifact.projectHint } : {}),
      text: truncateText(
        combinedText || `tools: ${mergedTools.join(", ")}`,
        maxChars
      ),
      ...(mergedTools.length > 0 ? { toolNames: mergedTools } : {}),
    })

    if (byKey.size >= maxRecords) break
  }

  return [...byKey.values()]
}

function extractSqliteReadOnly(
  artifact: DiscoveredTraceArtifact,
  maxRecords: number,
  maxChars: number
): readonly ExtractedTraceRecord[] {
  const stat = safeLstat(artifact.absolutePath)
  if (!stat || stat.isSymbolicLink() || !stat.isFile()) return []

  let db: DatabaseSync | null = null
  try {
    db = new DatabaseSync(artifact.absolutePath, { readOnly: true })
    const tables = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
      )
      .all() as Array<{ name: string }>
    const tableNames = new Set(tables.map((t) => t.name))
    const records: ExtractedTraceRecord[] = []

    const pushRow = (
      table: string,
      key: string,
      sessionId: string,
      role: "user" | "assistant" | "system" | "tool" | "memory",
      text: string,
      timestampMs: number
    ) => {
      if (!text.trim() || records.length >= maxRecords) return
      records.push({
        recordId: stableRecordId(
          artifact.adapterId,
          artifact.relativeKey,
          `${table}:${key}`
        ),
        adapterId: artifact.adapterId,
        sourceRelativeKey: artifact.relativeKey,
        sessionId,
        role,
        timestampMs,
        ...(artifact.projectHint ? { projectHint: artifact.projectHint } : {}),
        text: truncateText(text, maxChars),
      })
    }

    // OpenCode schema (`session`, `message`, `part` tables)
    if (tableNames.has("part") || tableNames.has("message")) {
      const targetTable = tableNames.has("part") ? "part" : "message"
      const cols = (
        db.prepare(`PRAGMA table_info("${targetTable}")`).all() as Array<{
          name: string
        }>
      ).map((c) => c.name)
      const colSet = new Set(cols)
      const idCol = colSet.has("id") ? "id" : "rowid"
      const sessionCol = colSet.has("session_id")
        ? "session_id"
        : colSet.has("message_id")
          ? "message_id"
          : null
      const dataCol = colSet.has("data")
        ? "data"
        : colSet.has("content")
          ? "content"
          : colSet.has("text")
            ? "text"
            : null
      const timeCol = colSet.has("time_created")
        ? "time_created"
        : colSet.has("created_at")
          ? "created_at"
          : null
      if (dataCol) {
        const selectParts = [
          `"${idCol}" AS row_id`,
          sessionCol ? `"${sessionCol}" AS session_id` : "'' AS session_id",
          `"${dataCol}" AS payload`,
          timeCol ? `"${timeCol}" AS ts` : "NULL AS ts",
        ]
        const rows = db
          .prepare(
            `SELECT ${selectParts.join(", ")} FROM "${targetTable}" LIMIT ?`
          )
          .all(maxRecords) as Array<{
          row_id: string | number
          session_id: string | number | null
          payload: unknown
          ts: unknown
        }>
        for (const row of rows) {
          let text = ""
          let role: "user" | "assistant" | "system" | "tool" | "memory" =
            "assistant"
          if (typeof row.payload === "string") {
            try {
              const parsed = JSON.parse(row.payload) as Record<string, unknown>
              if (typeof parsed.text === "string") text = parsed.text
              else if (typeof parsed.content === "string") text = parsed.content
              else text = row.payload
              if (parsed.role) role = normalizeRole(parsed.role)
            } catch {
              text = row.payload
            }
          }
          pushRow(
            targetTable,
            String(row.row_id),
            String(row.session_id || targetTable),
            role,
            text,
            parseTimestampMs(row.ts, artifact.mtimeMs)
          )
        }
      }
      if (records.length > 0) return records
    }

    // Codex memories SQLite (`memories`, `stage1_outputs`, `threads`, or generic text columns)
    const candidateTables = [
      "memories",
      "stage1_outputs",
      "threads",
      "sessions",
      "messages",
      "items",
    ].filter((name) => tableNames.has(name))

    const tablesToInspect =
      candidateTables.length > 0 ? candidateTables : [...tableNames].slice(0, 4)

    for (const table of tablesToInspect) {
      if (records.length >= maxRecords) break
      const cols = (
        db.prepare(`PRAGMA table_info("${table}")`).all() as Array<{
          name: string
        }>
      ).map((c) => c.name)
      const textCol = cols.find((c) =>
        /^(content|text|body|memory|summary|raw_memory|rollout_summary|prompt|value)$/i.test(
          c
        )
      )
      if (!textCol) continue
      const idCol = cols.includes("id") ? "id" : "rowid"
      const timeCol = cols.find((c) =>
        /^(updated_at|created_at|timestamp|ts)$/i.test(c)
      )
      const remaining = maxRecords - records.length
      const rows = db
        .prepare(
          `SELECT "${idCol}" AS row_id, "${textCol}" AS txt${timeCol ? `, "${timeCol}" AS ts` : ""} FROM "${table}" WHERE "${textCol}" IS NOT NULL LIMIT ?`
        )
        .all(remaining) as Array<{
        row_id: string | number
        txt: unknown
        ts?: unknown
      }>
      for (const row of rows) {
        if (typeof row.txt !== "string" || !row.txt.trim()) continue
        pushRow(
          table,
          String(row.row_id),
          table,
          table.includes("memor") ? "memory" : "assistant",
          row.txt,
          parseTimestampMs(row.ts, artifact.mtimeMs)
        )
      }
    }

    return records
  } finally {
    try {
      db?.close()
    } catch {
      // Ignore read-only close failures.
    }
  }
}

function resolveRoots(
  ctx: DiscoveryContext,
  adapterId: string,
  defaults: readonly string[]
): readonly string[] {
  const override = ctx.rootOverrides?.[adapterId]
  return override && override.length > 0 ? override : defaults
}

export class ClaudeCodeAdapter implements AgentTraceAdapter {
  readonly id = "claude_code" as const
  readonly displayName = "Claude Code"

  async discover(
    ctx: DiscoveryContext
  ): Promise<readonly DiscoveredTraceArtifact[]> {
    const roots = resolveRoots(ctx, this.id, [join(ctx.homeDir, ".claude")])
    const maxFiles = ctx.maxFilesPerAdapter ?? DEFAULT_MAX_FILES_PER_ADAPTER
    const maxFileBytes = ctx.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES
    const maxDepth = ctx.maxDepth ?? DEFAULT_MAX_DEPTH
    const found: DiscoveredTraceArtifact[] = []

    for (let i = 0; i < roots.length; i++) {
      const rootDir = roots[i]
      if (!rootDir || !existsSync(rootDir)) continue
      const prefix = roots.length === 1 ? "claude" : `claude-${i}`
      found.push(
        ...walkSafe({
          adapterId: this.id,
          rootDir,
          keyPrefix: prefix,
          maxFiles: Math.max(0, maxFiles - found.length),
          maxFileBytes,
          maxDepth,
          classify: (_fullPath, relPath) => {
            const lower = relPath.toLowerCase()
            if (lower.startsWith("projects/") && lower.endsWith(".jsonl")) {
              const segs = relPath.split("/")
              return {
                kind: "transcript_jsonl",
                projectHint: segs[1],
              }
            }
            if (
              lower === "claude.md" ||
              lower.endsWith("/claude.md") ||
              ((lower.startsWith("memory/") || lower.includes("/memory/")) &&
                lower.endsWith(".md"))
            ) {
              return { kind: "memory_markdown" }
            }
            return null
          },
        })
      )
    }
    return found
  }

  async extractForIndex(
    artifact: DiscoveredTraceArtifact,
    options?: {
      readonly maxRecords?: number
      readonly maxCharsPerRecord?: number
    }
  ): Promise<readonly ExtractedTraceRecord[]> {
    const maxRecords = options?.maxRecords ?? DEFAULT_MAX_RECORDS_PER_ARTIFACT
    const maxChars = options?.maxCharsPerRecord ?? DEFAULT_MAX_CHARS_PER_RECORD
    if (artifact.kind === "memory_markdown") {
      return extractMarkdownMemory(artifact, maxChars)
    }
    if (artifact.kind === "transcript_jsonl") {
      return extractGenericJsonl(artifact, maxRecords, maxChars)
    }
    return []
  }
}

export class CodexAdapter implements AgentTraceAdapter {
  readonly id = "codex" as const
  readonly displayName = "Codex"

  async discover(
    ctx: DiscoveryContext
  ): Promise<readonly DiscoveredTraceArtifact[]> {
    const roots = resolveRoots(ctx, this.id, [join(ctx.homeDir, ".codex")])
    const maxFiles = ctx.maxFilesPerAdapter ?? DEFAULT_MAX_FILES_PER_ADAPTER
    const maxFileBytes = ctx.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES
    const maxDepth = ctx.maxDepth ?? DEFAULT_MAX_DEPTH
    const found: DiscoveredTraceArtifact[] = []

    for (let i = 0; i < roots.length; i++) {
      const rootDir = roots[i]
      if (!rootDir || !existsSync(rootDir)) continue
      const prefix = roots.length === 1 ? "codex" : `codex-${i}`
      found.push(
        ...walkSafe({
          adapterId: this.id,
          rootDir,
          keyPrefix: prefix,
          maxFiles: Math.max(0, maxFiles - found.length),
          maxFileBytes,
          maxDepth,
          classify: (_fullPath, relPath) => {
            const lower = relPath.toLowerCase()
            const base = basename(lower)
            if (lower.startsWith("sessions/") && lower.endsWith(".jsonl")) {
              return { kind: "transcript_jsonl" }
            }
            if (lower.startsWith("sessions/") && lower.endsWith(".json")) {
              return { kind: "transcript_json" }
            }
            if (
              (lower.startsWith("memories/") || lower.includes("/memories/")) &&
              (lower.endsWith(".md") || lower.endsWith(".txt"))
            ) {
              return { kind: "memory_markdown" }
            }
            if (
              (base.startsWith("memories") || base.startsWith("state")) &&
              (base.endsWith(".sqlite") ||
                base.endsWith(".sqlite3") ||
                base.endsWith(".db"))
            ) {
              return { kind: "sqlite_db" }
            }
            return null
          },
        })
      )
    }
    return found
  }

  async extractForIndex(
    artifact: DiscoveredTraceArtifact,
    options?: {
      readonly maxRecords?: number
      readonly maxCharsPerRecord?: number
    }
  ): Promise<readonly ExtractedTraceRecord[]> {
    const maxRecords = options?.maxRecords ?? DEFAULT_MAX_RECORDS_PER_ARTIFACT
    const maxChars = options?.maxCharsPerRecord ?? DEFAULT_MAX_CHARS_PER_RECORD
    if (artifact.kind === "transcript_jsonl") {
      return extractGenericJsonl(artifact, maxRecords, maxChars)
    }
    if (artifact.kind === "memory_markdown") {
      return extractMarkdownMemory(artifact, maxChars)
    }
    if (artifact.kind === "sqlite_db") {
      return extractSqliteReadOnly(artifact, maxRecords, maxChars)
    }
    if (artifact.kind === "transcript_json") {
      const raw = readBoundedText(artifact.absolutePath)
      if (!raw || !raw.trim()) return []
      return [
        {
          recordId: stableRecordId(
            artifact.adapterId,
            artifact.relativeKey,
            "json:0"
          ),
          adapterId: artifact.adapterId,
          sourceRelativeKey: artifact.relativeKey,
          sessionId: basename(artifact.relativeKey, ".json"),
          role: "assistant",
          timestampMs: artifact.mtimeMs,
          text: truncateText(raw, maxChars),
        },
      ]
    }
    return []
  }
}

export class OpenCodeAdapter implements AgentTraceAdapter {
  readonly id = "opencode" as const
  readonly displayName = "OpenCode"

  async discover(
    ctx: DiscoveryContext
  ): Promise<readonly DiscoveredTraceArtifact[]> {
    const defaults = [
      join(ctx.homeDir, ".local", "share", "opencode"),
      join(ctx.homeDir, "Library", "Application Support", "opencode"),
      join(ctx.homeDir, ".opencode"),
    ]
    const roots = resolveRoots(ctx, this.id, defaults)
    const maxFiles = ctx.maxFilesPerAdapter ?? DEFAULT_MAX_FILES_PER_ADAPTER
    const maxFileBytes = ctx.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES
    const maxDepth = ctx.maxDepth ?? 4
    const found: DiscoveredTraceArtifact[] = []
    const seenPaths = new Set<string>()

    for (let i = 0; i < roots.length; i++) {
      const rootDir = roots[i]
      if (!rootDir || !existsSync(rootDir)) continue
      const prefix = roots.length === 1 ? "opencode" : `opencode-${i}`
      for (const item of walkSafe({
        adapterId: this.id,
        rootDir,
        keyPrefix: prefix,
        maxFiles: Math.max(0, maxFiles - found.length),
        maxFileBytes,
        maxDepth,
        classify: (_fullPath, relPath) => {
          const base = basename(relPath).toLowerCase()
          if (base === "opencode.db" || base.endsWith(".sqlite")) {
            return { kind: "sqlite_db" }
          }
          return null
        },
      })) {
        if (!seenPaths.has(item.absolutePath)) {
          seenPaths.add(item.absolutePath)
          found.push(item)
        }
      }
    }
    return found
  }

  async extractForIndex(
    artifact: DiscoveredTraceArtifact,
    options?: {
      readonly maxRecords?: number
      readonly maxCharsPerRecord?: number
    }
  ): Promise<readonly ExtractedTraceRecord[]> {
    const maxRecords = options?.maxRecords ?? DEFAULT_MAX_RECORDS_PER_ARTIFACT
    const maxChars = options?.maxCharsPerRecord ?? DEFAULT_MAX_CHARS_PER_RECORD
    if (artifact.kind === "sqlite_db") {
      return extractSqliteReadOnly(artifact, maxRecords, maxChars)
    }
    return []
  }
}

export class CursorAdapter implements AgentTraceAdapter {
  readonly id = "cursor" as const
  readonly displayName = "Cursor"

  async discover(
    ctx: DiscoveryContext
  ): Promise<readonly DiscoveredTraceArtifact[]> {
    const defaults = [
      join(ctx.homeDir, ".cursor"),
      join(
        ctx.homeDir,
        "Library",
        "Application Support",
        "Cursor",
        "User",
        "workspaceStorage"
      ),
    ]
    const roots = resolveRoots(ctx, this.id, defaults)
    const maxFiles = ctx.maxFilesPerAdapter ?? DEFAULT_MAX_FILES_PER_ADAPTER
    const maxFileBytes = ctx.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES
    const maxDepth = ctx.maxDepth ?? 4
    const found: DiscoveredTraceArtifact[] = []

    for (let i = 0; i < roots.length; i++) {
      const rootDir = roots[i]
      if (!rootDir || !existsSync(rootDir)) continue
      const prefix = roots.length === 1 ? "cursor" : `cursor-${i}`
      found.push(
        ...walkSafe({
          adapterId: this.id,
          rootDir,
          keyPrefix: prefix,
          maxFiles: Math.max(0, maxFiles - found.length),
          maxFileBytes,
          maxDepth,
          classify: (_fullPath, relPath) => {
            const lower = relPath.toLowerCase()
            const base = basename(lower)
            if (base === "state.vscdb") return { kind: "sqlite_db" }
            if (lower.endsWith(".jsonl")) return { kind: "transcript_jsonl" }
            if (lower.includes("rules") && lower.endsWith(".md")) {
              return { kind: "memory_markdown" }
            }
            return null
          },
        })
      )
    }
    return found
  }

  async extractForIndex(
    artifact: DiscoveredTraceArtifact,
    options?: {
      readonly maxRecords?: number
      readonly maxCharsPerRecord?: number
    }
  ): Promise<readonly ExtractedTraceRecord[]> {
    const maxRecords = options?.maxRecords ?? DEFAULT_MAX_RECORDS_PER_ARTIFACT
    const maxChars = options?.maxCharsPerRecord ?? DEFAULT_MAX_CHARS_PER_RECORD
    if (artifact.kind === "transcript_jsonl") {
      return extractGenericJsonl(artifact, maxRecords, maxChars)
    }
    if (artifact.kind === "memory_markdown") {
      return extractMarkdownMemory(artifact, maxChars)
    }
    if (artifact.kind === "sqlite_db") {
      return extractSqliteReadOnly(artifact, maxRecords, maxChars)
    }
    return []
  }
}

export class GeminiAntigravityAdapter implements AgentTraceAdapter {
  readonly id = "gemini_antigravity" as const
  readonly displayName = "Gemini / Antigravity"

  async discover(
    ctx: DiscoveryContext
  ): Promise<readonly DiscoveredTraceArtifact[]> {
    const defaults = [join(ctx.homeDir, ".gemini", "antigravity", "brain")]
    const roots = resolveRoots(ctx, this.id, defaults)
    const maxFiles = ctx.maxFilesPerAdapter ?? DEFAULT_MAX_FILES_PER_ADAPTER
    const maxFileBytes = ctx.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES
    const maxDepth = ctx.maxDepth ?? 5
    const found: DiscoveredTraceArtifact[] = []

    for (let i = 0; i < roots.length; i++) {
      const rootDir = roots[i]
      if (!rootDir || !existsSync(rootDir)) continue
      const prefix = roots.length === 1 ? "antigravity" : `antigravity-${i}`
      found.push(
        ...walkSafe({
          adapterId: this.id,
          rootDir,
          keyPrefix: prefix,
          maxFiles: Math.max(0, maxFiles - found.length),
          maxFileBytes,
          maxDepth,
          classify: (_fullPath, relPath) => {
            const lower = relPath.toLowerCase()
            if (lower.endsWith("transcript.jsonl")) {
              return { kind: "transcript_jsonl" }
            }
            return null
          },
        })
      )
    }
    return found
  }

  async extractForIndex(
    artifact: DiscoveredTraceArtifact,
    options?: {
      readonly maxRecords?: number
      readonly maxCharsPerRecord?: number
    }
  ): Promise<readonly ExtractedTraceRecord[]> {
    const maxRecords = options?.maxRecords ?? DEFAULT_MAX_RECORDS_PER_ARTIFACT
    const maxChars = options?.maxCharsPerRecord ?? DEFAULT_MAX_CHARS_PER_RECORD
    if (artifact.kind === "transcript_jsonl") {
      return extractGenericJsonl(artifact, maxRecords, maxChars)
    }
    return []
  }
}

export class T3CodeAdapter implements AgentTraceAdapter {
  readonly id = "t3_code" as const
  readonly displayName = "T3 Code"

  async discover(
    ctx: DiscoveryContext
  ): Promise<readonly DiscoveredTraceArtifact[]> {
    const defaults = [join(ctx.homeDir, ".t3", "userdata")]
    const roots = resolveRoots(ctx, this.id, defaults)
    const maxFiles = ctx.maxFilesPerAdapter ?? DEFAULT_MAX_FILES_PER_ADAPTER
    const maxFileBytes = ctx.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES
    const maxDepth = ctx.maxDepth ?? 6
    const found: DiscoveredTraceArtifact[] = []

    for (let i = 0; i < roots.length; i++) {
      const rootDir = roots[i]
      if (!rootDir || !existsSync(rootDir)) continue
      const prefix = roots.length === 1 ? "t3-code" : `t3-code-${i}`
      found.push(
        ...walkSafe({
          adapterId: this.id,
          rootDir,
          keyPrefix: prefix,
          maxFiles: Math.max(0, maxFiles - found.length),
          maxFileBytes,
          maxDepth,
          classify: (_fullPath, relPath) => {
            const lower = relPath.toLowerCase()
            if (lower.endsWith("transcript.jsonl")) {
              return { kind: "transcript_jsonl" }
            }
            if (lower.endsWith(".sqlite") || lower.endsWith(".db")) {
              return { kind: "sqlite_db" }
            }
            return null
          },
        })
      )
    }
    return found
  }

  async extractForIndex(
    artifact: DiscoveredTraceArtifact,
    options?: {
      readonly maxRecords?: number
      readonly maxCharsPerRecord?: number
    }
  ): Promise<readonly ExtractedTraceRecord[]> {
    const maxRecords = options?.maxRecords ?? DEFAULT_MAX_RECORDS_PER_ARTIFACT
    const maxChars = options?.maxCharsPerRecord ?? DEFAULT_MAX_CHARS_PER_RECORD
    if (artifact.kind === "transcript_jsonl") {
      return extractGenericJsonl(artifact, maxRecords, maxChars)
    }
    if (artifact.kind === "sqlite_db") {
      return extractSqliteReadOnly(artifact, maxRecords, maxChars)
    }
    return []
  }
}

export class AgentTraceAdapterRegistry {
  private readonly adapters = new Map<string, AgentTraceAdapter>()

  constructor(initialAdapters: readonly AgentTraceAdapter[] = []) {
    for (const adapter of initialAdapters) {
      this.register(adapter)
    }
  }

  register(adapter: AgentTraceAdapter): void {
    this.adapters.set(adapter.id, adapter)
  }

  unregister(adapterId: string): boolean {
    return this.adapters.delete(adapterId)
  }

  get(adapterId: string): AgentTraceAdapter | undefined {
    return this.adapters.get(adapterId)
  }

  list(): readonly AgentTraceAdapter[] {
    return [...this.adapters.values()]
  }

  async discoverAll(
    ctx: DiscoveryContext,
    enabledAdapterIds?: readonly string[]
  ): Promise<readonly DiscoveredTraceArtifact[]> {
    const allowSet =
      enabledAdapterIds && enabledAdapterIds.length > 0
        ? new Set(enabledAdapterIds)
        : null
    const all: DiscoveredTraceArtifact[] = []
    for (const adapter of this.adapters.values()) {
      if (allowSet && !allowSet.has(adapter.id)) continue
      const items = await adapter.discover(ctx)
      all.push(...items)
    }
    all.sort((a, b) =>
      `${a.adapterId}:${a.relativeKey}`.localeCompare(
        `${b.adapterId}:${b.relativeKey}`
      )
    )
    return all
  }
}

export function createDefaultAdapterRegistry(): AgentTraceAdapterRegistry {
  return new AgentTraceAdapterRegistry([
    new ClaudeCodeAdapter(),
    new CodexAdapter(),
    new OpenCodeAdapter(),
    new CursorAdapter(),
    new GeminiAntigravityAdapter(),
    new T3CodeAdapter(),
  ])
}
