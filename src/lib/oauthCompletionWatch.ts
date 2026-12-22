/**
 * Notices that a sign-in in another window finished, without hearing from
 * that window.
 *
 * A popup's own messages are unreliable: once it visits a sign-in page that
 * sends Cross-Origin-Opener-Policy it can no longer reach this tab, and this
 * tab reads `popup.closed === true` while it is still on screen (see
 * `closeConnectionWindow`). So the tab asks the server instead: it refreshes
 * on an interval and whenever it regains focus (which is what happens when the
 * finished window closes), until the server reports the connection or the
 * attempt times out.
 */
export interface OAuthCompletionWatchOptions {
  /** Starts a refetch of the state `isComplete` reads. */
  refresh: () => void | Promise<unknown>
  /** Whether the refreshed state shows the connection finished. */
  isComplete: () => boolean
  onComplete: () => void
  intervalMs?: number
  timeoutMs?: number
  target?: Window
}

export const OAUTH_COMPLETION_POLL_MS = 3000
export const OAUTH_COMPLETION_TIMEOUT_MS = 5 * 60_000

/** Starts watching; the returned function stops it. */
export function watchOAuthCompletion(
  options: OAuthCompletionWatchOptions
): () => void {
  const target = options.target ?? window
  let stopped = false
  let refreshing = false
  const stop = () => {
    if (stopped) return
    stopped = true
    target.clearInterval(timer)
    target.clearTimeout(deadline)
    target.removeEventListener("focus", tick)
  }
  const completeIfReady = (): boolean => {
    if (stopped || !options.isComplete()) return false
    stop()
    options.onComplete()
    return true
  }
  function tick() {
    if (stopped || completeIfReady() || refreshing) return
    const result = options.refresh()
    if (
      result !== null &&
      result !== undefined &&
      typeof (result as PromiseLike<unknown>).then === "function"
    ) {
      refreshing = true
      void Promise.resolve(result)
        .catch(() => undefined)
        .finally(() => {
          refreshing = false
          completeIfReady()
        })
    }
  }
  const timer = target.setInterval(
    tick,
    options.intervalMs ?? OAUTH_COMPLETION_POLL_MS
  )
  const deadline = target.setTimeout(
    stop,
    options.timeoutMs ?? OAUTH_COMPLETION_TIMEOUT_MS
  )
  target.addEventListener("focus", tick)
  return stop
}
