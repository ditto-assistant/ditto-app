import { createSignal } from "solid-js"
import { normalizeProgressAppSlug } from "@/lib/progressAppIcons"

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
  turnKey?: string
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
      const slug = normalizeProgressAppSlug(item)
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
// Current active turn identity per scope (streamID / turnID / clientMessageID).
const activeTurnByScope = new Map<string, string>()
// Bounded per-scope set of turn keys whose visible text or terminal event
// already ran; delayed frames for those turns are rejected without blocking
// a subsequent turn whose `stream.start` was missed.
const MAX_TERMINATED_TURNS_PER_SCOPE = 16
const terminatedTurnsByScope = new Map<string, Set<string>>()
// Fallback suppression when a turn has no turnKey at all.
const suppressedTurnlessScopes = new Set<string>()

let nextUpdateId = 0

function normalizeTurnKey(turnKey?: string | null): string | undefined {
  const trimmed = typeof turnKey === "string" ? turnKey.trim() : ""
  return trimmed || undefined
}

function markTurnTerminated(scopeKey: string, turnKey: string): void {
  let set = terminatedTurnsByScope.get(scopeKey)
  if (!set) {
    set = new Set()
    terminatedTurnsByScope.set(scopeKey, set)
  }
  set.add(turnKey)
  while (set.size > MAX_TERMINATED_TURNS_PER_SCOPE) {
    const oldest = set.values().next().value
    if (oldest === undefined) break
    set.delete(oldest)
  }
}

/**
 * Mark the start of a new turn on `(sessionId, graphId)`, lifting any prior
 * turn's post-content/post-completion suppression and recording the new turn's
 * identity so delayed frames from an older turn cannot overwrite it.
 */
export function beginChatProgressTurn(
  sessionId: string | null | undefined,
  graphId: string | null | undefined,
  turnKey?: string | null
): void {
  const key = progressScopeKey(graphId, sessionId)
  const normalizedTurn = normalizeTurnKey(turnKey)
  const prevTurn = activeTurnByScope.get(key)
  if (prevTurn && normalizedTurn && prevTurn !== normalizedTurn) {
    markTurnTerminated(key, prevTurn)
  }
  if (normalizedTurn) {
    activeTurnByScope.set(key, normalizedTurn)
    terminatedTurnsByScope.get(key)?.delete(normalizedTurn)
  } else {
    activeTurnByScope.delete(key)
  }
  suppressedTurnlessScopes.delete(key)
  latestByScope.delete(key)
  setProgressByScope((prev) => {
    if (!(key in prev)) return prev
    const next = { ...prev }
    delete next[key]
    return next
  })
}

/**
 * Record a realtime `chat.progress` frame for a thread.
 * Keyed by `(graphId, sessionId)` so background threads retain independent
 * live status without interfering with the active conversation.
 */
export function applyChatProgressEvent(
  sessionId: string | null | undefined,
  graphId: string | null | undefined,
  raw: unknown,
  turnKey?: string | null
): ChatProgressState | null {
  const parsed = parseChatProgress(raw)
  if (!parsed) return null
  const key = progressScopeKey(graphId, sessionId)
  const incomingTurn = normalizeTurnKey(turnKey)
  const activeTurn = activeTurnByScope.get(key)

  if (incomingTurn) {
    if (terminatedTurnsByScope.get(key)?.has(incomingTurn)) {
      return null
    }
    if (activeTurn && activeTurn !== incomingTurn) {
      // A newer turn with a missed `stream.start` can claim the scope only if
      // the previous active turn has no live progress (already cleared); if
      // another turn is actively displaying progress, reject out-of-turn frames
      // unless the active turn was cleared.
      if (latestByScope.has(key)) {
        return null
      }
      markTurnTerminated(key, activeTurn)
      activeTurnByScope.set(key, incomingTurn)
      suppressedTurnlessScopes.delete(key)
    } else if (!activeTurn) {
      // First progress frame for a fresh turn whose `stream.start` wasn't
      // delivered lifts turnless suppression once and binds the turn identity.
      activeTurnByScope.set(key, incomingTurn)
      suppressedTurnlessScopes.delete(key)
    }
  } else if (suppressedTurnlessScopes.has(key)) {
    return null
  }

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
    turnKey: incomingTurn ?? activeTurn,
    updateId: ++nextUpdateId,
    at: Date.now(),
  }
  latestByScope.set(key, entry)
  setProgressByScope((prev) => ({ ...prev, [key]: entry }))
  return entry
}

/**
 * Clear the live progress state for a thread (called when assistant text
 * begins streaming or the turn completes/fails/cancels). Pass `turnKey` when
 * known so a stale completion for an older turn cannot clear or suppress a
 * newer turn already running in the same session.
 */
export function clearChatProgress(
  sessionId: string | null | undefined,
  graphId: string | null | undefined,
  options?: { suppressUntilStart?: boolean; turnKey?: string | null }
): void {
  const key = progressScopeKey(graphId, sessionId)
  const targetTurn = normalizeTurnKey(options?.turnKey)
  const activeTurn = activeTurnByScope.get(key)

  if (targetTurn) {
    if (options?.suppressUntilStart) {
      markTurnTerminated(key, targetTurn)
    }
    // Stale completion/content for an older turn must never clear or suppress
    // a newer active turn on the same session.
    if (activeTurn && activeTurn !== targetTurn) {
      return
    }
    if (activeTurn === targetTurn) {
      activeTurnByScope.delete(key)
    }
  } else if (options?.suppressUntilStart) {
    if (activeTurn) {
      markTurnTerminated(key, activeTurn)
      activeTurnByScope.delete(key)
    }
    suppressedTurnlessScopes.add(key)
  }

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
  suppressedTurnlessScopes.clear()
  terminatedTurnsByScope.clear()
  activeTurnByScope.clear()
  latestByScope.clear()
  setProgressByScope({})
}
