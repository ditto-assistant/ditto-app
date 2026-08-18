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
  const idleWindow = window as unknown as {
    requestIdleCallback?: (
      callback: IdleRequestCallback,
      options?: IdleRequestOptions
    ) => number
    cancelIdleCallback?: (handle: number) => void
  }

  if (idleWindow.requestIdleCallback) {
    const requestID = idleWindow.requestIdleCallback(work, {
      timeout: timeoutMs,
    })
    return () => idleWindow.cancelIdleCallback?.(requestID)
  }

  const timeoutID = window.setTimeout(work, fallbackDelayMs)
  return () => window.clearTimeout(timeoutID)
}
