import type { ThreadWriteScope } from "@/hooks/useThreads"

export interface PinWriteGuard {
  /** Snapshot the session's pin sequence right after starting `updateThread`. */
  trackRequest: () => void
  /** True when the captured scope is still active and no newer pin write has started. */
  isCurrent: () => boolean
  /** True when an error belongs to a superseded or out-of-scope write and should stay silent. */
  shouldIgnoreError: (error: unknown) => boolean
}

/**
 * Coordinates sidebar pin/unpin toast and inline-error reporting across rapid
 * toggles and account/graph switches.
 *
 * Capturing the sequence both before and right after invoking `updateThread`
 * handles two cases cleanly:
 * - If `updateThread` rejects before registering the write (e.g. unresolved
 *   workspace scope), the sequence remains at the pre-call value and the error
 *   is still reported unless a later write has since advanced it.
 * - If a later pin toggle starts while this request is in flight, the sequence
 *   advances past this write's captured value and stale success/error toasts
 *   are suppressed.
 */
export function createPinWriteGuard(options: {
  sessionId: string
  captureThreadWriteScope?: () => ThreadWriteScope | undefined
  pinWriteSequence?: (sessionId: string) => number
  isSupersededPinError?: (error: unknown) => boolean
}): PinWriteGuard {
  const scope = options.captureThreadWriteScope?.()
  let capturedSeq = options.pinWriteSequence?.(options.sessionId) ?? null

  const isCurrent = () =>
    (!scope || scope.inScope()) &&
    (capturedSeq === null ||
      options.pinWriteSequence?.(options.sessionId) === capturedSeq)

  return {
    trackRequest: () => {
      capturedSeq = options.pinWriteSequence?.(options.sessionId) ?? null
    },
    isCurrent,
    shouldIgnoreError: (error: unknown) =>
      Boolean(options.isSupersededPinError?.(error)) || !isCurrent(),
  }
}
