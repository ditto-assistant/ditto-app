export interface PostInteractiveWorkOptions {
  /** Latest point at which an idle callback should run. */
  timeoutMs?: number
  /** Safari/WKWebView fallback delay when requestIdleCallback is unavailable. */
  fallbackDelayMs?: number
}

/**
 * Schedule non-visual startup work after the browser has had an opportunity to
 * paint and accept input. iOS WKWebView does not consistently expose
 * requestIdleCallback, so its fallback must be meaningfully later than the
 * first frame rather than a near-immediate zero-delay timer.
 */
export function schedulePostInteractiveWork(
  work: () => void,
  options: PostInteractiveWorkOptions = {}
): () => void {
  const timeoutMs = options.timeoutMs ?? 3_000
  const fallbackDelayMs = options.fallbackDelayMs ?? 1_200

  if ("requestIdleCallback" in window) {
    const requestID = window.requestIdleCallback(work, { timeout: timeoutMs })
    return () => window.cancelIdleCallback(requestID)
  }

  const timeoutID = window.setTimeout(work, fallbackDelayMs)
  return () => window.clearTimeout(timeoutID)
}
