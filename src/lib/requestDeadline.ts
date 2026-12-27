/**
 * A signal that gives up on a request after `ms`. AbortSignal.timeout is
 * missing from older WebViews; there the request stays unbounded rather than
 * failing before it is sent.
 */
export function requestDeadline(ms: number): AbortSignal | undefined {
  return typeof AbortSignal.timeout === "function"
    ? AbortSignal.timeout(ms)
    : undefined
}

/** True when a request ran past its deadline, so its outcome is unknown. */
export function isRequestTimeout(error: unknown): boolean {
  // By name: AbortSignal.timeout's DOMException may come from another realm.
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { name?: unknown }).name === "TimeoutError"
  )
}
