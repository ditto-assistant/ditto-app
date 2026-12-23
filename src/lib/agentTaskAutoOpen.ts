const INLINE_TASK_AUTO_OPEN_SUPPRESSION_MS = 30_000

let suppressAutoOpenUntil = 0

/**
 * Keep the current surface in place for a task launched from an inline UI.
 * The suppression is consumed by the next 0 -> running transition and also
 * expires so a failed dispatch cannot affect an unrelated task later.
 */
export function suppressNextAgentTaskAutoOpen(
  now = Date.now(),
  durationMs = INLINE_TASK_AUTO_OPEN_SUPPRESSION_MS
) {
  suppressAutoOpenUntil = now + durationMs
}

export function shouldAutoOpenAgentTasks(
  previousCount: number,
  currentCount: number,
  now = Date.now()
) {
  if (currentCount <= 0 || previousCount !== 0) return false
  if (suppressAutoOpenUntil >= now) {
    suppressAutoOpenUntil = 0
    return false
  }
  suppressAutoOpenUntil = 0
  return true
}

export function resetAgentTaskAutoOpenSuppression() {
  suppressAutoOpenUntil = 0
}
