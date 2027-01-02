import type { Memory } from "@/api/memories"
import { isAgentSavedMemoryPair } from "@/lib/memory-utils"
import type { InfiniteData, Query, QueryCache } from "@tanstack/solid-query"

/**
 * In-memory retention for conversation feeds (DITTO-2802). A feed used to
 * keep every page the reader had ever loaded, for every visited thread, for
 * the whole session (CONVERSATION_GC_TIME_MS). Pages nobody can see are now
 * released, newest-first pages are always kept:
 *
 * - a feed nobody is showing keeps its head (switching back opens it at
 *   its newest page anyway, see `visiblePageCount`);
 * - the feed on screen keeps SETTLED_FEED_PAGES once its reader is back at
 *   the latest message after reading more than COLLAPSE_AFTER_PAGES back.
 *
 * Only the oldest pages are ever dropped. The head page, with any optimistic
 * or streaming pair in it, stays, and so does the cursor chain from it:
 * dropping the head instead is what once left a feed refetching from an old
 * cursor (see the head-repair effect in useConversationHistory). Scrolling
 * back after a release fetches the same pages again from the kept cursor.
 */
export const MAX_INITIAL_SAVES = 5
export const SETTLED_FEED_PAGES = 2
/** A short look back keeps its pages, so it does not refetch on every peek. */
export const COLLAPSE_AFTER_PAGES = 4

// Remember only pages actually needed to fill a short viewport. A manual
// scroll in a long chat must not make subsequent opens mount its older rows.
// Object identity keeps this hint local to the cached page and out of storage.
const viewportFills = new WeakSet<object>()
export function markViewportFill(page: object) {
  viewportFills.add(page)
}

export function retainedHeadPages(
  data?: InfiniteData<object>,
  session?: unknown
) {
  const second = data?.pages?.[1]
  if (!second) return 1
  const minimum = viewportFills.has(second) ? 2 : 1
  if (typeof session !== "string" || session === "main") return minimum
  // Both hydration and a refetch can replace the fill object while the
  // feed is unobserved. Keep the page containing the actual reply even
  // before a scope-change effect has a chance to see the new objects.
  let count = 1
  let remaining = MAX_INITIAL_SAVES
  while (count < data.pages.length && remaining > 0) {
    const rows = (data.pages[count - 1] as { items?: Memory[] } | undefined)
      ?.items
    if (
      !rows?.length ||
      rows.length > remaining ||
      !rows.every((row) => row && isAgentSavedMemoryPair(row))
    )
      break
    remaining -= rows.length
    count++
  }
  return Math.max(count, minimum)
}

const isConversationFeed = (query: Query) =>
  query.queryKey[0] === "conversations"

/**
 * Keep the newest `pageCount` pages of an idle infinite query. `setState`
 * merges, so `dataUpdatedAt` and `isInvalidated` are the query's own: a
 * stale or invalidated feed still refetches when it is shown again. A fetch
 * in flight writes the pages it started from, so a busy query is left alone.
 */
export function retainNewestPages(query: Query, pageCount: number): boolean {
  const data = query.state.data as InfiniteData<unknown> | undefined
  if (
    !data ||
    !Array.isArray(data.pages) ||
    !Array.isArray(data.pageParams) ||
    data.pages.length <= pageCount ||
    query.state.fetchStatus !== "idle"
  )
    return false
  query.setState({
    data: {
      pages: data.pages.slice(0, pageCount),
      pageParams: data.pageParams.slice(0, pageCount),
    },
  })
  return true
}

/**
 * Release older pages of every conversation feed that has no observer: when
 * its last observer leaves (a thread or space switch), and when a fetch
 * lands after that (a background stream's write, a late page). Runs on a
 * task of its own, outside the observer change that triggered it, and only
 * if nothing has started observing the feed again by then.
 */
export function retainHeadsOfUnwatchedFeeds(cache: QueryCache): () => void {
  const timers = new Map<Query, ReturnType<typeof setTimeout>>()
  const clearTimer = (query: Query) => {
    const existing = timers.get(query)
    if (existing !== undefined) {
      clearTimeout(existing)
      timers.delete(query)
    }
  }
  const unsubscribe = cache.subscribe((event) => {
    const query = event.query
    if (!isConversationFeed(query)) return
    // Cancel pending trim when a query leaves the cache so removed queries are
    // never mutated (TLA+ counterexample: Init -> removeObserver -> removeQueryFromCache -> fireTrimTimer).
    if (event.type === "removed") {
      clearTimer(query)
      return
    }
    // A fetch in flight blocks the trim, so retry once it ends via success,
    // error, or cancelQueries({ revert: true }) (which dispatches "setState"
    // with fetchStatus === "idle")
    // (TLA+ counterexample: Init -> startFetch -> removeObserver -> fireTrimTimer -> fetchCancelRevert).
    const settled =
      event.type === "observerRemoved" ||
      (event.type === "updated" &&
        (event.action.type === "success" ||
          event.action.type === "error" ||
          (event.action.type === "setState" &&
            query.state.fetchStatus === "idle")))
    if (!settled || query.getObserversCount() > 0 || timers.has(query)) return
    const currentData = query.state.data as InfiniteData<object> | undefined
    if (
      !currentData ||
      !Array.isArray(currentData.pages) ||
      currentData.pages.length <=
        retainedHeadPages(currentData, query.queryKey[3])
    ) {
      return
    }
    const timer = setTimeout(() => {
      timers.delete(query)
      if (
        cache.get(query.queryHash) !== query ||
        query.getObserversCount() !== 0
      ) {
        return
      }
      const data = query.state.data as InfiniteData<object> | undefined
      retainNewestPages(query, retainedHeadPages(data, query.queryKey[3]))
    }, 0)
    timers.set(query, timer)
  })
  return () => {
    unsubscribe()
    for (const timer of timers.values()) clearTimeout(timer)
    timers.clear()
  }
}

/** Outcome of one release attempt: finished, or refused by a blocker. */
export type ReleaseAttempt = "done" | "busy"

/**
 * Runs a release `delayMs` from now. An attempt refused by a blocker (a fetch
 * in flight, a turn being sent) is kept, and runs again `delayMs` after the
 * caller reports the blocker cleared with `unblocked()`. Retries come from
 * those transitions, never from polling, so a blocker that never clears costs
 * nothing. Every attempt rereads intent and can finish because the reader has
 * moved on. Scheduling again, or cancelling, drops a kept attempt.
 */
export function createReleaseScheduler(delayMs: number) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let blocked: (() => ReleaseAttempt) | undefined
  let generation = 0
  const schedule = (attempt: () => ReleaseAttempt) => {
    clearTimeout(timer)
    blocked = undefined
    const run = ++generation
    timer = setTimeout(() => {
      timer = undefined
      // Guard against reentrant cancel()/schedule() inside attempt()
      // (TLA+ counterexample: Init -> scheduleReleaseA1 -> tickClock -> fireReleaseTimerReentrantCancelThenBusy).
      if (attempt() === "busy" && run === generation) blocked = attempt
    }, delayMs)
  }
  return {
    schedule,
    unblocked: () => {
      if (blocked && timer === undefined) schedule(blocked)
    },
    cancel: () => {
      generation++
      clearTimeout(timer)
      timer = undefined
      blocked = undefined
    },
  }
}
