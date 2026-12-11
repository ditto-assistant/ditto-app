/**
 * Chats the app has already told the person it couldn't open.
 *
 * useThreads files "Couldn't open that chat" when the selected chat's lookup
 * answers 404/403. The chat socket's refusal of that same chat's topic would
 * otherwise add a second, generic "chat connection" notice (DITTO-3828). Only
 * a refusal for a chat recorded here is treated as already reported: a
 * refusal for any other subscription (a group chat whose access was revoked,
 * say) still reaches the person.
 */
const REPORTED_FOR_MS = 60_000

const reportedAt = new Map<string, number>()

export function noteUnreadableThreadReported(
  threadID: string,
  now: number = Date.now()
): void {
  if (!threadID) return
  reportedAt.set(threadID, now)
}

export function wasUnreadableThreadReported(
  threadID: string,
  now: number = Date.now()
): boolean {
  const at = reportedAt.get(threadID)
  if (at === undefined) return false
  if (now - at > REPORTED_FOR_MS) {
    reportedAt.delete(threadID)
    return false
  }
  return true
}

/** Test-only: forget every recorded chat. */
export function resetUnreadableThreadsForTest(): void {
  reportedAt.clear()
}
