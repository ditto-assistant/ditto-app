import { createEffect, createSignal } from "solid-js"

/** The slowest a run in progress is polled, so the most the clock can trail. */
const MAX_LAG_MS = 4_000

/**
 * What the server has confirmed about a run in progress: it was still going
 * at `to`. The clock on screen plays from `from` up to `to`, starting when
 * the answer arrived (`receivedAt`).
 */
export interface RunClock {
  from: number
  to: number
  receivedAt: number
}

/** Take in an answer to a request sent at `askedAt`. */
export function confirmRunClock(
  prev: RunClock | null,
  askedAt: number,
  receivedAt: number
): RunClock {
  const to = Math.max(prev?.to ?? 0, askedAt)
  return {
    from: Math.max(prev?.to ?? to, to - MAX_LAG_MS),
    to,
    receivedAt,
  }
}

/** The moment to measure a run in progress to. Never past `clock.to`. */
export function runClockTime(clock: RunClock, now: number): number {
  return Math.min(clock.to, clock.from + Math.max(0, now - clock.receivedAt))
}

/**
 * The clock for a run in progress. The page only learns that a run ended at
 * its next poll, so counting on from the browser clock shows time the run
 * never took, and the final duration then reads as a jump back. This one
 * trails by up to one poll and still ticks every second. Null until the run
 * has loaded.
 */
export function useRunClock(
  runId: () => string,
  query: { readonly isFetching: boolean; readonly dataUpdatedAt: number },
  isActive: () => boolean
): () => number | null {
  const [clock, setClock] = createSignal<RunClock | null>(null)
  const [now, setNow] = createSignal(Date.now())

  let currentId: string | undefined
  let askedAt = 0
  let seenUpdate = 0
  createEffect(
    () => ({
      id: runId(),
      fetching: query.isFetching,
      updatedAt: query.dataUpdatedAt,
    }),
    ({ id, fetching, updatedAt }) => {
      if (id !== currentId) {
        currentId = id
        askedAt = 0
        seenUpdate = 0
        setClock(null)
      }
      if (updatedAt && updatedAt !== seenUpdate) {
        seenUpdate = updatedAt
        // The run was still going when the server read it, which was after the
        // request left and maybe well before the answer arrived.
        const confirmed = askedAt || updatedAt
        const receivedAt = Date.now()
        setNow(receivedAt)
        setClock((prev) => confirmRunClock(prev, confirmed, receivedAt))
        askedAt = 0
      }
      if (!fetching) askedAt = 0
      else if (!askedAt) askedAt = Date.now()
    }
  )

  createEffect(isActive, (active) => {
    if (!active) return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  })

  return () => {
    const c = clock()
    return c && runClockTime(c, now())
  }
}
