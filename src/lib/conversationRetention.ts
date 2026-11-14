import type { InfiniteData, Query, QueryCache } from "@tanstack/solid-query"

/**
 * In-memory retention for conversation feeds (DITTO-2802). A feed used to
 * keep every page the reader had ever loaded, for every visited thread, for
 * the whole session (CONVERSATION_GC_TIME_MS). Pages nobody can see are now
 * released, newest-first pages are always kept:
 *
 * - a feed nobody is showing keeps its head page (switching back opens it at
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
export const SETTLED_FEED_PAGES = 2
/** A short look back keeps its pages, so it does not refetch on every peek. */
export const COLLAPSE_AFTER_PAGES = 4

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
  const scheduled = new Set<Query>()
  const timers = new Set<ReturnType<typeof setTimeout>>()
  const unsubscribe = cache.subscribe((event) => {
    const query = event.query
    if (!isConversationFeed(query)) return
    // A fetch in flight blocks the trim, so retry once it ends either way:
    // a failed fetch returns the query to idle with its pages intact.
    const settled =
      event.type === "observerRemoved" ||
      (event.type === "updated" &&
        (event.action.type === "success" || event.action.type === "error"))
    if (!settled || query.getObserversCount() > 0 || scheduled.has(query))
      return
    scheduled.add(query)
    const timer = setTimeout(() => {
      timers.delete(timer)
      scheduled.delete(query)
      if (query.getObserversCount() === 0) retainNewestPages(query, 1)
    }, 0)
    timers.add(timer)
  })
  return () => {
    unsubscribe()
    for (const timer of timers) clearTimeout(timer)
  }
}

/** Outcome of one release attempt: finished, or blocked by a fetch in flight. */
export type ReleaseAttempt = "done" | "busy"

/**
 * Run a release `delayMs` from now, and again every `delayMs` while it reports
 * a fetch in the way (`retainNewestPages` refuses to trim a busy query). The
 * attempt re-reads intent each time, so it can stop when the reader has moved.
 * Retries are bounded: a feed that never goes idle stops after `maxAttempts`.
 * Scheduling again replaces any pending attempt.
 */
export function createReleaseScheduler(delayMs: number, maxAttempts = 20) {
  let timer: ReturnType<typeof setTimeout> | undefined
  const cancel = () => {
    clearTimeout(timer)
    timer = undefined
  }
  const run = (attempt: () => ReleaseAttempt, n: number) => {
    cancel()
    timer = setTimeout(() => {
      timer = undefined
      if (attempt() === "busy" && n < maxAttempts) run(attempt, n + 1)
    }, delayMs)
  }
  return {
    schedule: (attempt: () => ReleaseAttempt) => run(attempt, 1),
    cancel,
  }
}
