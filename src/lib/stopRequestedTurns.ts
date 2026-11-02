/**
 * Turns this device asked the backend to stop.
 *
 * A stopped queue turn does not end with a cancellation frame of its own: the
 * backend cancels the prompt and the worker closes the stream with a generic
 * `stream.error` ("response ended before a durable assistant message was
 * created"). Without this record the chat bridge cannot tell a deliberate stop
 * from a provider failure and renders troubleshooting advice for it.
 *
 * Entries expire so a stale mark can never relabel a later, genuine failure.
 */

const STOP_REQUEST_TTL_MS = 2 * 60 * 1000
const MAX_TRACKED_TURNS = 64

const requestedAt = new Map<string, number>()

function prune(now: number) {
  for (const [turnID, at] of requestedAt) {
    if (now - at > STOP_REQUEST_TTL_MS) requestedAt.delete(turnID)
  }
  while (requestedAt.size > MAX_TRACKED_TURNS) {
    const oldest = requestedAt.keys().next().value
    if (oldest === undefined) break
    requestedAt.delete(oldest)
  }
}

export function markTurnStopRequested(turnID: string, now = Date.now()) {
  if (!turnID) return
  requestedAt.delete(turnID)
  requestedAt.set(turnID, now)
  prune(now)
}

/** Forget a stop that never reached the backend, so a later failure reads as one. */
export function clearTurnStopRequested(turnID: string) {
  requestedAt.delete(turnID)
}

export function wasTurnStopRequested(
  turnID: string | undefined,
  now = Date.now()
): boolean {
  if (!turnID) return false
  const at = requestedAt.get(turnID)
  if (at === undefined) return false
  if (now - at > STOP_REQUEST_TTL_MS) {
    requestedAt.delete(turnID)
    return false
  }
  return true
}

export function resetStopRequestedTurnsForTest() {
  requestedAt.clear()
}
