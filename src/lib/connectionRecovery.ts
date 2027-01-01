import {
  focusManager,
  onlineManager,
  type Query,
  type QueryClient,
} from "@tanstack/solid-query"
import { getErrorStatus } from "@/types/errors"

/** Waits between reachability checks while the connection stays down. */
const CHECK_DELAYS_MS = [5_000, 10_000, 15_000]
const CHECK_TIMEOUT_MS = 10_000
/**
 * How often one query is retried although the server answers. A read that
 * still fails then (blocked by an extension, say) is left to its own Retry.
 */
const MAX_RETRIES_PER_QUERY = 3

/** True when a request never got an HTTP answer. */
export function isConnectionFailure(error: unknown): boolean {
  return (
    error instanceof Error &&
    getErrorStatus(error) === undefined &&
    /failed to fetch|networkerror|load failed|network request failed/i.test(
      error.message
    )
  )
}

/**
 * Resolves when the server says it can serve requests, and rejects otherwise.
 *
 * This reads the answer instead of settling for any answer: a public Wi-Fi's
 * sign-in page and a server that is still restarting both answer, and each
 * would use up one of a read's few retries.
 */
export async function checkServerReady(
  url: string,
  signal: AbortSignal
): Promise<void> {
  const response = await fetch(url, {
    cache: "no-store",
    credentials: "omit",
    signal,
  })
  if (!response.ok) throw new Error(`Not ready: HTTP ${response.status}`)
}

/**
 * Retries on-screen reads that failed while the connection was down, once the
 * server answers again.
 *
 * TanStack Query does this only for the browser's `online` event. A stalled
 * Wi-Fi, a VPN change or a dropped tunnel fails requests without that event,
 * and every failed read then kept its error until a reload (DITTO-4087).
 *
 * `checkReachable` resolves when the server is ready and rejects when it is
 * not (`checkServerReady`). It runs only while a visible page has such a failed read. Retries
 * go through `query.onOnline()`, so `enabled` and `refetchOnReconnect` apply as
 * they do for a real reconnect. Returns the uninstall.
 */
export function installConnectionRecovery(
  client: QueryClient,
  checkReachable: (signal: AbortSignal) => Promise<unknown>
): () => void {
  const cache = client.getQueryCache()
  const retries = new WeakMap<Query, number>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let check: AbortController | undefined
  let failedChecks = 0
  let uninstalled = false

  const waiting = () =>
    cache
      .getAll()
      .filter(
        (query) =>
          query.state.status === "error" &&
          query.state.fetchStatus === "idle" &&
          isConnectionFailure(query.state.error) &&
          (retries.get(query) ?? 0) < MAX_RETRIES_PER_QUERY &&
          query.observers.some((observer) => observer.shouldFetchOnReconnect())
      )

  // Hidden or known offline: the focus and online listeners below resume it.
  const paused = () => !focusManager.isFocused() || !onlineManager.isOnline()

  const schedule = () => {
    // TLA+ (Init -> query0DetachObserver -> query0FailsConnection): do not arm
    // a recovery timer when uninstalled or when no query is eligible to retry.
    if (
      uninstalled ||
      timer !== undefined ||
      check ||
      paused() ||
      waiting().length === 0
    )
      return
    const delay =
      CHECK_DELAYS_MS[Math.min(failedChecks, CHECK_DELAYS_MS.length - 1)]
    timer = setTimeout(() => {
      timer = undefined
      void run()
    }, delay)
  }

  const run = async () => {
    if (paused()) return
    if (waiting().length === 0) {
      failedChecks = 0
      return
    }
    const current = new AbortController()
    check = current
    const timeout = setTimeout(() => current.abort(), CHECK_TIMEOUT_MS)
    let reachable = true
    try {
      await checkReachable(current.signal)
    } catch {
      reachable = false
    } finally {
      clearTimeout(timeout)
    }
    if (check !== current) return
    check = undefined
    if (!reachable) {
      // TLA+ (Init -> query0FailsConnection -> tickClock -> fireRetryTimer ->
      // query0FailsHttp -> checkRejectsUnreachable): reset backoff instead of
      // rescheduling when all waiters disappeared while the probe was in flight.
      if (waiting().length === 0) {
        failedChecks = 0
        return
      }
      failedChecks += 1
      schedule()
      return
    }
    failedChecks = 0
    for (const query of waiting()) {
      // TLA+ (Init -> query0FailsConnection -> query1FailsConnection -> tickClock ->
      // fireRetryTimer -> checkResolvesReachableMidUninstall): stop retrying
      // remaining queries if an earlier query's refetch triggers uninstall/pause.
      if (uninstalled || paused()) break
      retries.set(query, (retries.get(query) ?? 0) + 1)
      query.onOnline()
    }
  }

  const stop = () => {
    clearTimeout(timer)
    timer = undefined
    const running = check
    check = undefined
    running?.abort()
  }

  const resume = () => {
    if (paused()) {
      stop()
      return
    }
    // `failedChecks` stays, so switching windows during a long outage doesn't
    // bring back the quickest checks.
    if (waiting().length > 0) schedule()
    else failedChecks = 0
  }

  const unsubscribe = [
    cache.subscribe((event) => {
      if (event.type === "updated") {
        if (event.action.type === "success") retries.delete(event.query)
        else if (
          event.action.type === "error" &&
          isConnectionFailure(event.action.error)
        )
          schedule()
      } else if (
        // A screen opened onto a read that had already failed.
        event.type === "observerAdded" &&
        isConnectionFailure(event.query.state.error)
      ) {
        schedule()
      }
    }),
    focusManager.subscribe(resume),
    onlineManager.subscribe((online) => {
      // The network really changed, so check again soon.
      if (online) failedChecks = 0
      resume()
    }),
  ]

  // Reads can fail before this module has loaded.
  resume()

  return () => {
    uninstalled = true
    unsubscribe.forEach((off) => off())
    stop()
  }
}
