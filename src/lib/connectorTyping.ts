/**
 * Who is typing in a connector thread, right now.
 *
 * Typing is the one piece of chat state that must NOT go in the query cache:
 * it is true for a few seconds, it is never worth persisting, and TanStack's
 * cache is built to remember things. This is a small reactive store instead —
 * notices land in it from the socket, and they expire on a clock, because the
 * person who closes their laptop mid-sentence never sends a cancel.
 *
 * The reducers below are pure so every rule (who replaces whom, when someone
 * stops, how several typers read as one sentence) is testable without a socket.
 */

import { createSignal } from "solid-js"
import type {
  ConnectorTypingAction,
  ConnectorTypingNotice,
} from "@/api/connectors"

/** One person typing in one thread, with the moment the notice goes stale. */
export interface ConnectorTypingEntry {
  senderId: string
  senderName: string
  action: ConnectorTypingAction
  /** Epoch ms after which this notice is no longer true. */
  expiresAt: number
}

/**
 * How long a notice may last, whatever the server claims. A bad or hostile
 * `expiresInMs` must not be able to pin "typing…" to the screen forever.
 */
const MAX_TYPING_MS = 30_000

/**
 * Folds new notices into a thread's current typers.
 *
 * A repeat from the same person refreshes their entry (that is what keeps a
 * long message from flickering), "cancel" removes them, and anyone whose notice
 * has run out is dropped on the way through — so an abandoned indicator cannot
 * survive by being ignored.
 */
export function applyTypingNotices(
  current: readonly ConnectorTypingEntry[],
  notices: readonly ConnectorTypingNotice[],
  now: number = Date.now()
): ConnectorTypingEntry[] {
  const bySender = new Map<string, ConnectorTypingEntry>()
  for (const entry of current) {
    if (entry.expiresAt > now) bySender.set(entry.senderId, entry)
  }
  for (const notice of notices) {
    if (!notice.senderId) continue
    if (notice.action === "cancel") {
      bySender.delete(notice.senderId)
      continue
    }
    bySender.set(notice.senderId, {
      senderId: notice.senderId,
      senderName: notice.senderName,
      action: notice.action,
      expiresAt: now + Math.min(notice.expiresInMs, MAX_TYPING_MS),
    })
  }
  return [...bySender.values()]
}

/** The entries still true at `now`. */
export function activeTypingEntries(
  entries: readonly ConnectorTypingEntry[],
  now: number = Date.now()
): ConnectorTypingEntry[] {
  return entries.filter((entry) => entry.expiresAt > now)
}

/** What one person is doing, as a verb phrase. */
function actionPhrase(action: ConnectorTypingAction): string {
  switch (action) {
    case "photo":
      return "is sending a photo"
    case "video":
      return "is sending a video"
    case "voice":
      return "is recording a voice message"
    case "document":
      return "is sending a file"
    case "sticker":
      return "is choosing a sticker"
    default:
      return "is typing"
  }
}

/**
 * The sentence under the thread.
 *
 * One person gets the specific verb, because "recording a voice message" is
 * genuinely different information. Several people collapse to plain "typing":
 * enumerating who is doing what is noise at exactly the moment the reader is
 * waiting for a message. Someone the mirror has never seen is "Someone" — still
 * true, still useful, and better than a blank name.
 */
export function connectorTypingLabel(
  entries: readonly ConnectorTypingEntry[]
): string {
  const named = entries.map((entry) => entry.senderName.trim() || "Someone")
  switch (named.length) {
    case 0:
      return ""
    case 1:
      return `${named[0]} ${actionPhrase(entries[0].action)}…`
    case 2:
      return `${named[0]} and ${named[1]} are typing…`
    default:
      return `${named.length} people are typing…`
  }
}

// ---------------------------------------------------------------------------
// The store
// ---------------------------------------------------------------------------

type TypingState = Record<string, ConnectorTypingEntry[]>

const [typingState, setTypingState] = createSignal<TypingState>({})

/** How often expired notices are swept. Cheap, and only while anyone types. */
const SWEEP_MS = 1_000

let sweepTimer: ReturnType<typeof setInterval> | undefined

function ensureSweeping(): void {
  if (sweepTimer !== undefined) return
  sweepTimer = setInterval(() => {
    const now = Date.now()
    let changed = false
    const next: TypingState = {}
    for (const [sessionID, entries] of Object.entries(typingState())) {
      const active = activeTypingEntries(entries, now)
      if (active.length !== entries.length) changed = true
      if (active.length > 0) next[sessionID] = active
    }
    if (changed) setTypingState(next)
    // Nobody is typing anywhere: stop the timer rather than tick forever.
    if (Object.keys(next).length === 0) {
      clearInterval(sweepTimer)
      sweepTimer = undefined
    }
  }, SWEEP_MS)
}

/** Records notices pushed by the socket. */
export function recordConnectorTyping(
  notices: readonly ConnectorTypingNotice[],
  now: number = Date.now()
): void {
  if (notices.length === 0) return
  const bySession = new Map<string, ConnectorTypingNotice[]>()
  for (const notice of notices) {
    const list = bySession.get(notice.sessionId) ?? []
    list.push(notice)
    bySession.set(notice.sessionId, list)
  }
  setTypingState((current) => {
    const next = { ...current }
    for (const [sessionID, sessionNotices] of bySession) {
      const entries = applyTypingNotices(
        next[sessionID] ?? [],
        sessionNotices,
        now
      )
      if (entries.length > 0) next[sessionID] = entries
      else delete next[sessionID]
    }
    return next
  })
  ensureSweeping()
}

/** Who is typing in one thread, reactively. */
export function connectorTypingFor(
  sessionID: string | null | undefined
): ConnectorTypingEntry[] {
  if (!sessionID) return []
  return typingState()[sessionID] ?? []
}

/** Test seam: forget everything and stop the sweep. */
export function resetConnectorTyping(): void {
  setTypingState({})
  if (sweepTimer !== undefined) {
    clearInterval(sweepTimer)
    sweepTimer = undefined
  }
}
