import { createSignal } from "solid-js"

/**
 * Realtime rolling progress summary emitted by the backend (`chat.progress`)
 * over the agent-chat WebSocket and SSE streams while Ditto works on a turn.
 */
export type ChatProgressPhase = "thinking" | "memory" | "tools" | "writing"

export interface ChatProgressPayload {
  summary: string
  icons: string[]
  phase?: ChatProgressPhase
  seq?: number
}

export interface ChatProgressState extends ChatProgressPayload {
  updateId: number
  at: number
}

const VALID_PHASES: ReadonlySet<string> = new Set([
  "thinking",
  "memory",
  "tools",
  "writing",
])

const MAX_ICONS = 4
const MAX_SUMMARY_CHARS = 80

export function parseChatProgress(raw: unknown): ChatProgressPayload | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const record = raw as Record<string, unknown>
  const summaryRaw =
    typeof record.summary === "string" ? record.summary.trim() : ""
  if (!summaryRaw) return null
  const chars = Array.from(summaryRaw)
  const summary =
    chars.length > MAX_SUMMARY_CHARS
      ? chars.slice(0, MAX_SUMMARY_CHARS).join("").trim()
      : summaryRaw

  const icons: string[] = []
  if (Array.isArray(record.icons)) {
    const seen = new Set<string>()
    for (const item of record.icons) {
      if (typeof item !== "string") continue
      const slug = item.trim().toLowerCase()
      if (!slug || seen.has(slug)) continue
      seen.add(slug)
      icons.push(slug)
      if (icons.length >= MAX_ICONS) break
    }
  }

  const phaseRaw = typeof record.phase === "string" ? record.phase.trim() : ""
  const phase = VALID_PHASES.has(phaseRaw)
    ? (phaseRaw as ChatProgressPhase)
    : undefined

  const seq =
    typeof record.seq === "number" &&
    Number.isFinite(record.seq) &&
    record.seq > 0
      ? Math.floor(record.seq)
      : undefined

  return { summary, icons, phase, seq }
}

const DEFAULT_SESSION = "main"

function progressScopeKey(graphId?: string | null, sessionId?: string | null) {
  return `${graphId || ""}\0${sessionId || DEFAULT_SESSION}`
}

const [progressByScope, setProgressByScope] = createSignal<
  Record<string, ChatProgressState>
>({})

// Synchronous mirror of the latest entry per scope so rapid same-tick
// WebSocket frames enforce seq ordering before Solid 2 flushes signals.
const latestByScope = new Map<string, ChatProgressState>()

let nextUpdateId = 0

/**
 * Record a realtime `chat.progress` frame for a thread.
 * Keyed by `(graphId, sessionId)` so background threads retain independent
 * live status without interfering with the active conversation.
 */
export function applyChatProgressEvent(
  sessionId: string | null | undefined,
  graphId: string | null | undefined,
  raw: unknown
): ChatProgressState | null {
  const parsed = parseChatProgress(raw)
  if (!parsed) return null
  const key = progressScopeKey(graphId, sessionId)
  const existing = latestByScope.get(key)
  // Once a sequenced frame is active for a turn, ignore unsequenced frames so
  // they cannot erase stale-frame protection, and ignore duplicate/older seqs
  // (e.g. when delivered over both WebSocket and SSE).
  if (existing?.seq !== undefined) {
    if (parsed.seq === undefined || parsed.seq <= existing.seq) {
      return existing
    }
  }
  const entry: ChatProgressState = {
    ...parsed,
    updateId: ++nextUpdateId,
    at: Date.now(),
  }
  latestByScope.set(key, entry)
  setProgressByScope((prev) => ({ ...prev, [key]: entry }))
  return entry
}

/**
 * Clear the live progress state for a thread (called when assistant text
 * begins streaming or the turn completes/fails/cancels).
 */
export function clearChatProgress(
  sessionId: string | null | undefined,
  graphId: string | null | undefined
): void {
  const key = progressScopeKey(graphId, sessionId)
  latestByScope.delete(key)
  setProgressByScope((prev) => {
    if (!(key in prev)) return prev
    const next = { ...prev }
    delete next[key]
    return next
  })
}

/** Read the active rolling progress update for a thread, if any. */
export function activeChatProgress(
  sessionId?: string | null,
  graphId?: string | null
): ChatProgressState | undefined {
  return progressByScope()[progressScopeKey(graphId, sessionId)]
}

/** Test / sign-out reset helper. Keep nextUpdateId monotonic so rapid resets never collide keys. */
export function resetChatProgress(): void {
  latestByScope.clear()
  setProgressByScope({})
}
