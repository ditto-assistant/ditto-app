import { createSignal } from "solid-js"

/**
 * Canonical realtime moods Pixel can display.
 * The first 22 match backend/pkg/services/chatemote.Mood (classified by Jev
 * and streamed as `chat.emote` frames over the existing chat WebSocket/SSE).
 * Extra local moods cover client-side micro-states (e.g. peeking on idle).
 */
export const CHAT_EMOTE_MOODS = [
  "happy",
  "curious",
  "excited",
  "thinking",
  "focused",
  "proud",
  "warm",
  "dimples",
  "cool",
  "wink",
  "love",
  "shocked",
  "alarm",
  "rushed",
  "nervous",
  "determined",
  "workout",
  "sad",
  "sleepy",
  "flat",
  "bashful",
  "celebrate",
  "peek",
  "rest",
  "content",
  "cozy",
  "smirk",
  "oops",
  "pleading",
  "sideeye",
  "stern",
  "crying",
  "admire",
  "haul",
  "chatty",
] as const

export type ChatEmoteMood = (typeof CHAT_EMOTE_MOODS)[number]

export type ChatEmotePhase =
  | "draft"
  | "prompt"
  | "memory"
  | "working"
  | "response"
  | "error"
  | "local"

export type ChatEmoteMotion = "" | "hop" | "nod" | "shake" | "lie"

export interface ChatEmotePayload {
  mood: ChatEmoteMood
  phase?: ChatEmotePhase
  motion?: ChatEmoteMotion
  confidence?: number
}

export interface ChatEmoteState extends ChatEmotePayload {
  seq: number
  at: number
  source: "server" | "local"
}

const VALID_MOOD_SET: ReadonlySet<string> = new Set(CHAT_EMOTE_MOODS)
const VALID_MOTION_SET: ReadonlySet<string> = new Set([
  "",
  "hop",
  "nod",
  "shake",
  "lie",
])
const VALID_PHASE_SET: ReadonlySet<string> = new Set([
  "draft",
  "prompt",
  "memory",
  "working",
  "response",
  "error",
  "local",
])

export function isChatEmoteMood(value: unknown): value is ChatEmoteMood {
  return typeof value === "string" && VALID_MOOD_SET.has(value)
}

export function defaultMotionForMood(mood: ChatEmoteMood): ChatEmoteMotion {
  switch (mood) {
    case "excited":
    case "cool":
    case "love":
    case "shocked":
    case "celebrate":
    case "wink":
      return "hop"
    case "proud":
      return "nod"
    case "alarm":
      return "shake"
    case "flat":
    case "sleepy":
      return "lie"
    default:
      return ""
  }
}

export function parseChatEmote(raw: unknown): ChatEmotePayload | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const record = raw as Record<string, unknown>
  const moodRaw = typeof record.mood === "string" ? record.mood.trim() : ""
  if (!isChatEmoteMood(moodRaw)) return null

  const phaseRaw = typeof record.phase === "string" ? record.phase.trim() : ""
  const phase = VALID_PHASE_SET.has(phaseRaw)
    ? (phaseRaw as ChatEmotePhase)
    : undefined

  const motionRaw =
    typeof record.motion === "string" ? record.motion.trim() : undefined
  const motion =
    motionRaw !== undefined && VALID_MOTION_SET.has(motionRaw)
      ? (motionRaw as ChatEmoteMotion)
      : defaultMotionForMood(moodRaw)

  const confidence =
    typeof record.confidence === "number" && Number.isFinite(record.confidence)
      ? record.confidence
      : undefined

  return { mood: moodRaw, phase, motion, confidence }
}

const DEFAULT_SESSION = "main"

function emoteScopeKey(graphId?: string | null, sessionId?: string | null) {
  return `${graphId || ""}\0${sessionId || DEFAULT_SESSION}`
}

const [emotesByScope, setEmotesByScope] = createSignal<
  Record<string, ChatEmoteState>
>({})
const [memoryPulseByScope, setMemoryPulseByScope] = createSignal<
  Record<string, number>
>({})

let nextSeq = 0
let nextDraftSeq = 0
const activeDraftSeqByScope = new Map<string, number>()
const appliedDraftSeqByScope = new Map<string, number>()

export interface ApplyChatEmoteOptions {
  /** Monotonic client draft sequence echoed on `phase: "draft"` frames. */
  draftSeq?: number
}

/**
 * Allocate a fresh sequence token for an in-flight draft emote classification
 * on `(graphId, sessionId)`. Supersedes any earlier in-flight draft request
 * for the same scope so late responses cannot overwrite newer typing.
 */
export function beginDraftEmoteRequest(
  graphId?: string | null,
  sessionId?: string | null
): number {
  const key = emoteScopeKey(graphId, sessionId)
  const seq = ++nextDraftSeq
  activeDraftSeqByScope.set(key, seq)
  return seq
}

/**
 * Whether a `phase: "draft"` reply carrying `draftSeq` has already been applied
 * for `(graphId, sessionId)`. Used by `useDraftEmote` to detect when a
 * WebSocket dropped before answering an in-flight draft classification.
 */
export function hasDraftEmoteApplied(
  graphId: string | null | undefined,
  sessionId: string | null | undefined,
  draftSeq: number
): boolean {
  if (draftSeq <= 0) return false
  return (
    appliedDraftSeqByScope.get(emoteScopeKey(graphId, sessionId)) === draftSeq
  )
}

/**
 * Invalidate any pending or displayed `phase: "draft"` emote for a scope
 * (e.g. composer emptied, message sent, streaming started, or thread switch).
 * Never clears a real turn emote (`prompt`, `working`, `response`, `error`).
 */
export function invalidateDraftEmote(
  graphId?: string | null,
  sessionId?: string | null
): void {
  const key = emoteScopeKey(graphId, sessionId)
  activeDraftSeqByScope.delete(key)
  appliedDraftSeqByScope.delete(key)
  setEmotesByScope((prev) => {
    const existing = prev[key]
    if (!existing || existing.phase !== "draft") return prev
    const next = { ...prev }
    delete next[key]
    return next
  })
}

/**
 * Record a realtime `chat.emote` frame received from WebSocket, SSE, or the
 * draft-emote REST fallback for a thread. Keyed by `(graphId, sessionId)` so
 * background threads retain their latest emote without disturbing the active chat.
 */
export function applyChatEmoteEvent(
  sessionId: string | null | undefined,
  graphId: string | null | undefined,
  raw: unknown,
  options?: ApplyChatEmoteOptions
): ChatEmoteState | null {
  const parsed = parseChatEmote(raw)
  if (!parsed) return null
  const key = emoteScopeKey(graphId, sessionId)
  if (parsed.phase === "draft") {
    const expected = activeDraftSeqByScope.get(key)
    if (!expected) return null
    const echoedDraftSeq =
      raw !== null && typeof raw === "object" && !Array.isArray(raw)
        ? (raw as Record<string, unknown>).draftSeq
        : undefined
    const draftSeq =
      options?.draftSeq ??
      (typeof echoedDraftSeq === "number" ? echoedDraftSeq : undefined)
    if (draftSeq !== undefined && draftSeq > 0 && draftSeq !== expected) {
      return null
    }
    appliedDraftSeqByScope.set(key, expected)
  } else {
    // A real turn emote supersedes any pre-send draft classification in flight.
    // Preserve appliedDraftSeqByScope so WS disconnect recovery can still tell
    // whether an earlier draft frame was already answered.
    activeDraftSeqByScope.delete(key)
  }
  const entry: ChatEmoteState = {
    ...parsed,
    seq: ++nextSeq,
    at: Date.now(),
    source: "server",
  }
  setEmotesByScope((prev) => ({ ...prev, [key]: entry }))
  return entry
}

/**
 * Read the latest emote state for a thread.
 */
export function activeChatEmote(
  graphId?: string | null,
  sessionId?: string | null
): ChatEmoteState | undefined {
  return emotesByScope()[emoteScopeKey(graphId, sessionId)]
}

/**
 * Trigger a Memory Orb glow pulse for the given thread when memories are
 * recalled or saved.
 */
export function notifyMemoryOrbPulse(
  graphId?: string | null,
  sessionId?: string | null
): void {
  const key = emoteScopeKey(graphId, sessionId)
  setMemoryPulseByScope((prev) => ({
    ...prev,
    [key]: (prev[key] ?? 0) + 1,
  }))
}

export function memoryOrbPulseCount(
  graphId?: string | null,
  sessionId?: string | null
): number {
  return memoryPulseByScope()[emoteScopeKey(graphId, sessionId)] ?? 0
}

/** Test / sign-out reset helper. */
export function resetChatEmotes(): void {
  setEmotesByScope({})
  setMemoryPulseByScope({})
  activeDraftSeqByScope.clear()
  appliedDraftSeqByScope.clear()
  nextSeq = 0
  nextDraftSeq = 0
}
