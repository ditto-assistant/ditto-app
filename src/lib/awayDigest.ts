/**
 * Ditto speaks first (DITTO-2887). One shared answer per session: the
 * controller (`AwayDigestController`) reports opens and heartbeats and puts
 * the latest "while you were away" message here; Home draws it as Ditto's
 * opening turn and leaves the keyboard closed while it is there.
 *
 * The answer is scoped to one account: a different uid never sees another's
 * message, and `reset` drops it on sign-out or an account switch.
 */
import { createSignal } from "solid-js"
import type { AwayDigestMessage } from "@/api/awayDigest"

/** idle: nothing asked yet (or the feature is off). */
export type AwayDigestStatus = "idle" | "pending" | "settled"

export const AWAY_DIGEST_ORIGIN = "away_digest"

/** Heartbeat while the app is visible. The backend's away threshold is 30m. */
export const AWAY_DIGEST_HEARTBEAT_MS = 5 * 60_000

/**
 * QA knob: a positive number of seconds shortens the backend's away
 * threshold. Preview and local backends honor it; production ignores it.
 */
export const AWAY_DIGEST_MIN_AWAY_KEY = "ditto.awayDigest.minAwaySeconds"

const DISMISSED_KEY = "ditto.awayDigest.dismissed"

/**
 * Longest automatic composer focus waits for an open to answer. A stalled
 * request must not leave the composer unfocusable for the whole visit.
 */
export const AWAY_DIGEST_MAX_WAIT_MS = 8_000

/** How long after a message arrives automatic composer focus stays off. */
export const AWAY_DIGEST_FOCUS_HOLD_MS = 2 * 60_000

type AwayDigestState = {
  uid: string
  status: AwayDigestStatus
  message: AwayDigestMessage | null
  /** When the current message arrived on this page (ms since epoch). */
  arrivedAt: number
}

// The value is plain and always current, so an event handler that runs right
// after a write (the composer's resume handler, say) reads the new answer; the
// signal only tells reactive readers (Home's opening turn) to re-read. Solid
// batches signal writes until the next flush, which a plain read would miss.
let current: AwayDigestState = {
  uid: "",
  status: "idle",
  message: null,
  arrivedAt: 0,
}
const [version, setVersion] = createSignal(0, { ownedWrite: true })

function state(): AwayDigestState {
  void version()
  return current
}

function setState(next: AwayDigestState) {
  current = next
  setVersion((n) => n + 1)
}

/** The opening message for uid, unless it was dismissed. */
export function awayDigestMessage(uid: string | undefined) {
  const s = state()
  if (!uid || s.uid !== uid || !s.message) return null
  return isDismissed(s.message.pairId) ? null : s.message
}

/** Whether an open for uid is still in flight. */
export function awayDigestPending(uid: string | undefined) {
  const s = state()
  return !!uid && s.uid === uid && s.status === "pending"
}

/**
 * Whether automatic composer focus should wait: an open is in flight, or
 * Ditto just spoke first. Ditto's turn is the thing to read, so the keyboard
 * stays closed until the person reaches for it. Explicit focus requests (a tap,
 * a shortcut) are never held.
 */
export function awayDigestHoldsFocus(uid: string | undefined) {
  const s = state()
  if (!uid || s.uid !== uid) return false
  if (s.status === "pending") return true
  return (
    !!s.message &&
    !isDismissed(s.message.pairId) &&
    Date.now() - s.arrivedAt < AWAY_DIGEST_FOCUS_HOLD_MS
  )
}

export function setAwayDigestPending(uid: string) {
  const prev = state()
  const same = prev.uid === uid
  setState({
    uid,
    status: "pending",
    message: same ? prev.message : null,
    arrivedAt: same ? prev.arrivedAt : 0,
  })
}

/**
 * Settles an open. `message` undefined keeps what was shown (a heartbeat-era
 * open that found nothing new must not erase the turn on screen); null
 * clears it.
 */
export function settleAwayDigest(
  uid: string,
  message: AwayDigestMessage | null | undefined
) {
  const prev = state()
  if (prev.uid !== uid) return
  const next = message === undefined ? prev.message : message
  setState({
    uid,
    status: "settled",
    message: next,
    arrivedAt:
      next && next.pairId !== prev.message?.pairId
        ? Date.now()
        : prev.arrivedAt,
  })
}

export function resetAwayDigest() {
  setState({ uid: "", status: "idle", message: null, arrivedAt: 0 })
}

// Dismissal lives in sessionStorage, per pair: a reload in the same tab does
// not bring back a message the person closed; a new period's message (a new
// pair) shows again.
let dismissedMemory = new Set<string>()

function readDismissed(): Set<string> {
  try {
    const raw = sessionStorage.getItem(DISMISSED_KEY)
    if (raw) {
      const ids = JSON.parse(raw)
      // Merge: a dismissal kept only in memory (a failed write) survives a
      // later successful read of the older stored list.
      if (Array.isArray(ids))
        dismissedMemory = new Set([...dismissedMemory, ...ids.map(String)])
    }
  } catch {
    // Storage unavailable: the in-memory set is the record for this page.
  }
  return dismissedMemory
}

const [dismissedRevision, setDismissedRevision] = createSignal(0, {
  ownedWrite: true,
})

function isDismissed(pairId: string) {
  void dismissedRevision()
  return readDismissed().has(pairId)
}

export function dismissAwayDigest(pairId: string) {
  const ids = readDismissed()
  ids.add(pairId)
  try {
    sessionStorage.setItem(DISMISSED_KEY, JSON.stringify([...ids].slice(-20)))
  } catch {
    // Kept in memory only.
  }
  setDismissedRevision((n) => n + 1)
}

/** The QA threshold override, when one is set. */
export function awayDigestMinAwaySeconds(): number | undefined {
  try {
    const n = Number(localStorage.getItem(AWAY_DIGEST_MIN_AWAY_KEY))
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : undefined
  } catch {
    return undefined
  }
}
