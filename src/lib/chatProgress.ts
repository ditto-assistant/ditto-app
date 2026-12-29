import { createSignal } from "solid-js"
import { msg, type TranslateFn } from "@/i18n"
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
  detail?: string
  step?: number
  total?: number
}

export interface ChatProgressState extends ChatProgressPayload {
  updateId: number
  at: number
  turnKey?: string
  /**
   * True when this update arrived after visible pre-tool narration in the same
   * turn (e.g. a multi-round tool call resuming progress underneath narration).
   */
  resumedAfterContent?: boolean
}

const VALID_PHASES: ReadonlySet<string> = new Set([
  "thinking",
  "memory",
  "tools",
  "writing",
])

const MAX_ICONS = 4
const MAX_SUMMARY_CHARS = 80
const MAX_DETAIL_CHARS = 120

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

  let detail: string | undefined
  if (typeof record.detail === "string") {
    const collapsed = record.detail.replace(/\s+/g, " ").trim()
    if (collapsed) {
      const detailChars = Array.from(collapsed)
      detail =
        detailChars.length > MAX_DETAIL_CHARS
          ? detailChars.slice(0, MAX_DETAIL_CHARS).join("").trim()
          : collapsed
    }
  }

  const rawStep =
    typeof record.step === "number" &&
    Number.isFinite(record.step) &&
    record.step >= 1
      ? Math.floor(record.step)
      : undefined
  const rawTotal =
    typeof record.total === "number" &&
    Number.isFinite(record.total) &&
    record.total >= 1
      ? Math.floor(record.total)
      : undefined
  const total =
    rawStep !== undefined && rawTotal !== undefined ? rawTotal : undefined
  const step =
    rawStep !== undefined && total !== undefined
      ? Math.min(rawStep, total)
      : undefined

  return {
    summary,
    icons,
    phase,
    seq,
    ...(detail ? { detail } : {}),
    ...(step !== undefined && total !== undefined ? { step, total } : {}),
  }
}

/**
 * Fallback live progress for an in-flight initial Gmail connection scan before
 * the first backend `chat.progress` frame arrives (or after a mid-scan reload).
 * Leaves `step`/`total` unset so the bar renders indeterminate until real
 * backend stages arrive.
 */
export function initialAppConnectedProgress(
  marker: string | null | undefined,
  t: TranslateFn
): ChatProgressState | undefined {
  if (!marker) return undefined
  const normalized = marker.trim().toLowerCase()
  if (
    normalized !== "connected gmail" &&
    !normalized.startsWith("connected gmail ")
  ) {
    return undefined
  }
  return {
    summary: t(msg("Connecting to your Gmail inbox")),
    icons: ["gmail"],
    phase: "tools",
    detail: t(msg("Looking for requests and deadlines")),
    updateId: 0,
    at: 0,
  }
}

const DEFAULT_SESSION = "main"

function progressScopeKey(graphId?: string | null, sessionId?: string | null) {
  return `${graphId || ""}\0${sessionId || DEFAULT_SESSION}`
}

const [progressByScope, setProgressByScope] = createSignal<
  Record<string, ChatProgressState>
>({})
// Reactive mirror of scopes whose live progress was explicitly paused by
// visible assistant content or cleared on turn completion, so callers can
// distinguish "no backend frame yet" from "progress was suppressed".
const [suppressedByScope, setSuppressedByScope] = createSignal<
  Record<string, true>
>({})

function markScopeSuppressed(key: string, suppressed: boolean): void {
  setSuppressedByScope((prev) => {
    const has = key in prev
    if (suppressed === has) return prev
    const next = { ...prev }
    if (suppressed) next[key] = true
    else delete next[key]
    return next
  })
}

// Synchronous mirror of the latest entry per scope so rapid same-tick
// WebSocket frames enforce seq ordering before Solid 2 flushes signals.
const latestByScope = new Map<string, ChatProgressState>()
// Current active turn identity aliases per scope (a single turn can be known by
// clientMessageID on SSE, streamID/turnID on WS stream frames, and turnID/
// messageID/clientMessageID on durable queue rows).
const activeTurnKeysByScope = new Map<string, Set<string>>()
// Timestamp of the latest start, frame, or content-pause activity for the
// active keyed turn per scope, so a freshly started or content-paused turn
// cannot be evicted before STALE_PROGRESS_LOCK_MS.
const activeTurnActivityAtByScope = new Map<string, number>()
// Bounded per-scope set of turn keys whose visible text or terminal event
// already ran; delayed frames for those turns are rejected without blocking
// a subsequent turn whose `stream.start` was missed.
const MAX_TERMINATED_TURNS_PER_SCOPE = 32
const terminatedTurnsByScope = new Map<string, Set<string>>()
// Fallback suppression when a turn has no turnKey at all (or after an active
// keyed turn clears, to reject late turnless frames until the next turn starts).
const suppressedTurnlessScopes = new Set<string>()
// When visible assistant text streams mid-turn (e.g. brief narration before a
// tool call), hide the current progress bar and record the highest seq seen so
// delayed pre-content frames cannot reappear, while a strictly newer seq from a
// subsequent tool step can resume progress without terminating the turn.
const contentPausedMinSeqByScope = new Map<string, number>()
// Maximum time a live progress entry from a turn whose terminal event was lost
// can lock out a different incoming turn whose `stream.start` was also missed.
export const STALE_PROGRESS_LOCK_MS = 60_000

export type ChatProgressTurnIdentity =
  | string
  | readonly (string | null | undefined)[]
  | null
  | undefined

let nextUpdateId = 0

function normalizeTurnKeys(turnIdentity?: ChatProgressTurnIdentity): string[] {
  if (!turnIdentity) return []
  const raw =
    typeof turnIdentity === "string" ? [turnIdentity] : Array.from(turnIdentity)
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    const trimmed = typeof item === "string" ? item.trim() : ""
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    out.push(trimmed)
  }
  return out
}

function setsOverlap(
  active: ReadonlySet<string> | undefined,
  incoming: readonly string[]
): boolean {
  if (!active || active.size === 0 || incoming.length === 0) return false
  for (const key of incoming) {
    if (active.has(key)) return true
  }
  return false
}

function markTurnsTerminated(
  scopeKey: string,
  turnKeys: Iterable<string>
): void {
  let set = terminatedTurnsByScope.get(scopeKey)
  if (!set) {
    set = new Set()
    terminatedTurnsByScope.set(scopeKey, set)
  }
  for (const turnKey of turnKeys) {
    set.add(turnKey)
  }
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
 * If `turnKey` shares an alias with the already-active turn (e.g. SSE started
 * with `clientMessageID` and WS `stream.start` arrives with `[streamID, turnID,
 * clientMessageID]`), merges the new aliases into the active turn without
 * wiping live progress.
 */
export function beginChatProgressTurn(
  sessionId: string | null | undefined,
  graphId: string | null | undefined,
  turnKey?: ChatProgressTurnIdentity
): void {
  const key = progressScopeKey(graphId, sessionId)
  const nextKeys = normalizeTurnKeys(turnKey)
  const prevActive = activeTurnKeysByScope.get(key)

  if (nextKeys.length > 0 && setsOverlap(prevActive, nextKeys)) {
    for (const k of nextKeys) {
      prevActive?.add(k)
      terminatedTurnsByScope.get(key)?.delete(k)
    }
    activeTurnActivityAtByScope.set(key, Date.now())
    suppressedTurnlessScopes.delete(key)
    if (!contentPausedMinSeqByScope.has(key)) markScopeSuppressed(key, false)
    return
  }

  suppressedTurnlessScopes.delete(key)
  contentPausedMinSeqByScope.delete(key)
  markScopeSuppressed(key, false)
  if (prevActive && prevActive.size > 0) {
    markTurnsTerminated(key, prevActive)
  }
  if (nextKeys.length > 0) {
    activeTurnKeysByScope.set(key, new Set(nextKeys))
    activeTurnActivityAtByScope.set(key, Date.now())
    const terminated = terminatedTurnsByScope.get(key)
    if (terminated) {
      for (const k of nextKeys) terminated.delete(k)
    }
  } else {
    activeTurnKeysByScope.delete(key)
    activeTurnActivityAtByScope.delete(key)
  }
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
  turnKey?: ChatProgressTurnIdentity
): ChatProgressState | null {
  const parsed = parseChatProgress(raw)
  if (!parsed) return null
  const key = progressScopeKey(graphId, sessionId)
  const incomingKeys = normalizeTurnKeys(turnKey)
  const activeAliases = activeTurnKeysByScope.get(key)

  if (incomingKeys.length > 0) {
    const matchesActive = setsOverlap(activeAliases, incomingKeys)
    const terminated = terminatedTurnsByScope.get(key)
    if (
      !matchesActive &&
      terminated &&
      incomingKeys.some((k) => terminated.has(k))
    ) {
      return null
    }
    if (activeAliases && activeAliases.size > 0) {
      if (matchesActive) {
        for (const k of incomingKeys) {
          if (!terminated?.has(k)) activeAliases.add(k)
        }
      } else {
        // A newer turn with a missed `stream.start` can claim the scope only
        // after the active turn has gone stale (lost terminal event).
        // TLA+ counterexamples (chatProgress.tla.ts):
        // 1. Init -> beginTurn1 -> applyTurn1ToolsSeq2Alias2
        // 2. Init -> applyTurnlessSeq1 -> tickClock -> applyTurn1ThinkingSeq1 -> tickClock -> applyTurn1ToolsSeq2Alias2
        const existing = latestByScope.get(key)
        const activityAt = activeTurnActivityAtByScope.get(key) ?? 0
        const lockAt = Math.max(existing?.at ?? 0, activityAt)
        if (lockAt > 0 && Date.now() - lockAt < STALE_PROGRESS_LOCK_MS) {
          return null
        }
        markTurnsTerminated(key, activeAliases)
        activeTurnKeysByScope.set(key, new Set(incomingKeys))
        activeTurnActivityAtByScope.set(key, Date.now())
        suppressedTurnlessScopes.delete(key)
        contentPausedMinSeqByScope.delete(key)
        markScopeSuppressed(key, false)
        latestByScope.delete(key)
      }
    } else {
      // First progress frame for a fresh turn whose `stream.start` wasn't
      // delivered lifts turnless suppression once and binds the turn identity.
      activeTurnKeysByScope.set(key, new Set(incomingKeys))
      activeTurnActivityAtByScope.set(key, Date.now())
      suppressedTurnlessScopes.delete(key)
      contentPausedMinSeqByScope.delete(key)
      markScopeSuppressed(key, false)
    }
  } else if (suppressedTurnlessScopes.has(key)) {
    return null
  }

  const existing = latestByScope.get(key)
  const pausedMinSeq = contentPausedMinSeqByScope.get(key)
  let resumedAfterContent = false
  if (pausedMinSeq !== undefined) {
    // Reject delayed pre-content, unsequenced, or non-tool frames while
    // paused on visible text. Only a strictly newer `tools` phase may resume
    // progress; once resumed by tools, a subsequent `writing` phase (waiting on
    // the post-tool model round) may follow until new visible text pauses again.
    const canResumePhase =
      parsed.phase === "tools" ||
      (existing?.resumedAfterContent === true && parsed.phase === "writing")
    if (
      parsed.seq === undefined ||
      parsed.seq <= pausedMinSeq ||
      !canResumePhase
    ) {
      return null
    }
    resumedAfterContent = true
  }

  // Once a sequenced frame is active for a turn, ignore unsequenced frames so
  // they cannot erase stale-frame protection, and ignore duplicate/older seqs
  // (e.g. when delivered over both WebSocket and SSE).
  if (existing?.seq !== undefined) {
    if (parsed.seq === undefined || parsed.seq <= existing.seq) {
      return existing
    }
  }
  const activePrimary =
    incomingKeys[0] ?? activeTurnKeysByScope.get(key)?.values().next().value
  const entry: ChatProgressState = {
    ...parsed,
    turnKey: activePrimary,
    updateId: ++nextUpdateId,
    at: Date.now(),
    ...(resumedAfterContent || existing?.resumedAfterContent
      ? { resumedAfterContent: true }
      : {}),
  }
  latestByScope.set(key, entry)
  if (activeTurnKeysByScope.has(key)) {
    activeTurnActivityAtByScope.set(key, entry.at)
  }
  setProgressByScope((prev) => ({ ...prev, [key]: entry }))
  return entry
}

/**
 * Hide live progress when visible non-whitespace assistant text begins
 * streaming, without permanently terminating the turn. Delayed frames at or
 * below the last seen `seq` stay suppressed, while a strictly newer `seq` from
 * a subsequent multi-round tool step can resume progress cleanly.
 */
export function pauseChatProgressForContent(
  sessionId: string | null | undefined,
  graphId: string | null | undefined,
  turnKey?: ChatProgressTurnIdentity
): void {
  const key = progressScopeKey(graphId, sessionId)
  const targetKeys = normalizeTurnKeys(turnKey)
  const activeAliases = activeTurnKeysByScope.get(key)

  if (targetKeys.length > 0) {
    const matchesActive = setsOverlap(activeAliases, targetKeys)
    const terminated = terminatedTurnsByScope.get(key)
    if (
      !matchesActive &&
      terminated &&
      targetKeys.some((k) => terminated.has(k))
    ) {
      return
    }
    if (activeAliases && activeAliases.size > 0 && !matchesActive) {
      return
    }
    if (!activeAliases || activeAliases.size === 0) {
      activeTurnKeysByScope.set(key, new Set(targetKeys))
    }
  }

  const existing = latestByScope.get(key)
  const prevMin = contentPausedMinSeqByScope.get(key) ?? 0
  const nextMin = Math.max(prevMin, existing?.seq ?? 0)
  contentPausedMinSeqByScope.set(key, nextMin)
  if (activeTurnKeysByScope.has(key)) {
    activeTurnActivityAtByScope.set(key, Date.now())
  }
  markScopeSuppressed(key, true)

  latestByScope.delete(key)
  setProgressByScope((prev) => {
    if (!(key in prev)) return prev
    const next = { ...prev }
    delete next[key]
    return next
  })
}

/**
 * Clear the live progress state for a thread (called when a turn completes,
 * fails, or cancels). Pass `turnKey` when known so a stale completion for an
 * older turn cannot clear or suppress a newer turn already running in the same
 * session.
 */
export function clearChatProgress(
  sessionId: string | null | undefined,
  graphId: string | null | undefined,
  options?: { suppressUntilStart?: boolean; turnKey?: ChatProgressTurnIdentity }
): void {
  const key = progressScopeKey(graphId, sessionId)
  const targetKeys = normalizeTurnKeys(options?.turnKey)
  const activeAliases = activeTurnKeysByScope.get(key)

  if (targetKeys.length > 0) {
    const matchesActive = setsOverlap(activeAliases, targetKeys)
    if (options?.suppressUntilStart) {
      markTurnsTerminated(key, targetKeys)
      if (matchesActive && activeAliases) {
        markTurnsTerminated(key, activeAliases)
        suppressedTurnlessScopes.add(key)
      }
    }
    // Stale completion/content for an older turn must never clear or suppress
    // a newer active turn on the same session.
    if (activeAliases && activeAliases.size > 0 && !matchesActive) {
      return
    }
    if (matchesActive) {
      activeTurnKeysByScope.delete(key)
      activeTurnActivityAtByScope.delete(key)
    }
  } else if (options?.suppressUntilStart) {
    if (activeAliases && activeAliases.size > 0) {
      markTurnsTerminated(key, activeAliases)
      activeTurnKeysByScope.delete(key)
      activeTurnActivityAtByScope.delete(key)
    }
    suppressedTurnlessScopes.add(key)
  }

  const wasPausedForContent = contentPausedMinSeqByScope.has(key)
  contentPausedMinSeqByScope.delete(key)
  markScopeSuppressed(
    key,
    options?.suppressUntilStart !== false || wasPausedForContent
  )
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

/**
 * True when live progress for `(sessionId, graphId)` was explicitly paused by
 * streamed assistant content or cleared on turn completion, distinguishing it
 * from a fresh/reloaded turn waiting on its first backend `chat.progress` frame.
 */
export function isChatProgressSuppressed(
  sessionId?: string | null,
  graphId?: string | null
): boolean {
  return Boolean(suppressedByScope()[progressScopeKey(graphId, sessionId)])
}

/** Test / sign-out reset helper. Keep nextUpdateId monotonic so rapid resets never collide keys. */
export function resetChatProgress(): void {
  suppressedTurnlessScopes.clear()
  contentPausedMinSeqByScope.clear()
  terminatedTurnsByScope.clear()
  activeTurnKeysByScope.clear()
  activeTurnActivityAtByScope.clear()
  latestByScope.clear()
  setProgressByScope({})
  setSuppressedByScope({})
}
