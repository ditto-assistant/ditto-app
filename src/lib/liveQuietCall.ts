/** How long a call may stay silent before it asks whether anyone is there. */
export const LIVE_QUIET_CALL_MS = 10 * 60_000
/** How long the question waits for an answer before the call ends. */
export const LIVE_QUIET_CALL_GRACE_MS = 2 * 60_000

interface LiveQuietCallOptions {
  /** Nothing has been heard for LIVE_QUIET_CALL_MS. */
  onAsk: () => void
  /** The question no longer applies: someone answered, or the call ended. */
  onAnswered: () => void
  /** Nobody answered. */
  onEnd: () => void
}

/**
 * Ends a call nobody is on. A call is billed for every second it stays
 * connected, spoken or not, so one left on a table with the screen off would
 * otherwise run until the balance is gone (DITTO-3196).
 */
export function createLiveQuietCall(options: LiveQuietCallOptions) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let lastHeardAt = 0
  let asking = false

  const wait = (ms: number, next: () => void): void => {
    clearTimeout(timer)
    timer = setTimeout(next, ms)
  }

  // Speech only moves the clock; the timer catches up when it fires, so a
  // long conversation doesn't reschedule it on every word.
  const check = (): void => {
    const left = lastHeardAt + LIVE_QUIET_CALL_MS - Date.now()
    if (left > 0) {
      wait(left, check)
      return
    }
    asking = true
    // Counted from the question, not from the silence: a sleeping device can
    // fire this late, and the person still gets the whole time to answer.
    wait(LIVE_QUIET_CALL_GRACE_MS, options.onEnd)
    options.onAsk()
  }

  const heard = (): void => {
    if (timer === undefined) return
    lastHeardAt = Date.now()
    if (!asking) return
    asking = false
    wait(LIVE_QUIET_CALL_MS, check)
    options.onAnswered()
  }

  return {
    /** Starts watching. A call that reconnects keeps its clock. */
    start: (): void => {
      if (timer !== undefined) return
      lastHeardAt = Date.now()
      wait(LIVE_QUIET_CALL_MS, check)
    },
    /** Someone, or Ditto, said or did something. */
    heard,
    stop: (): void => {
      clearTimeout(timer)
      timer = undefined
      if (!asking) return
      asking = false
      options.onAnswered()
    },
  }
}
