import { deep, latest } from "solid-js"

/**
 * Reads a query's data without suspending or throwing.
 *
 * In solid-query v6 a `.data` read joins Solid's async graph: it suspends into
 * the nearest `<Loading>` while a first load is in flight and throws to
 * `<Errored>` on an error with no stale data. (A disabled query with an empty
 * cache reads as `undefined`; see patches/README.md.) Code written for v5 expects `undefined` instead, so
 * call sites that already handle missing data read through this guard; only
 * reads that deliberately rely on a `<Loading>` boundary use `.data` directly.
 */
export function queryData<T>(query: {
  readonly data: T
  readonly isSuccess: boolean
  readonly isRefetchError: boolean
}): T | undefined {
  return query.isSuccess || query.isRefetchError ? query.data : undefined
}

/**
 * The pages an infinite query has loaded. `queryData` alone answers nothing
 * once a later page fails, although the earlier ones are still there.
 */
export function loadedPages<Page>(query: {
  readonly data: { pages: Page[] } | undefined
  readonly isSuccess: boolean
  readonly isRefetchError: boolean
  readonly isFetchNextPageError: boolean
}): Page[] {
  const data = query.isFetchNextPageError ? query.data : queryData(query)
  return data?.pages ?? []
}

/**
 * `deep()` for optional query data. Solid 2's `deep` throws on `undefined`,
 * which is exactly what `queryData` returns before a query has data, so a
 * `deep(queryData(query))` crashed every surface that rendered before its
 * first answer.
 */
export function deepData<T>(value: T | undefined): T | undefined {
  return value === undefined ? undefined : deep(value)
}

/**
 * `queryData` for readers that may show the last answer for one more round
 * trip: while a query that already answered fetches again, this returns that
 * answer instead of waiting for the new one.
 *
 * Once solid-query v6's `.data` has a value, it chains every later fetch (a
 * mount-time refetch of stale data, a poll, an invalidation) and stays
 * pending until that fetch lands. A tracked read of it, through `queryData`
 * too, holds the whole transaction that made the read. A space switch
 * remounts Home and re-keys the sidebar, so one such read kept the app on the
 * old space, header and clicks included, until a refetch answered
 * (DITTO-3065). `latest` serves the committed value of a fetch in flight and
 * re-runs the reader when the new value lands.
 *
 * Not `retainedQueryData` (`components/workflows`), which keeps an account's
 * last answer across resets through an effect. This one only reads past a
 * fetch in flight.
 *
 * Use it for chrome and side panels. Keep `queryData` where a reader must not
 * render before the refetched answer does. Measure the switch after adopting
 * it: the header switcher still held with it, and reads the QueryClient cache
 * instead (useCachedAccessibleKnowledgeGraphs).
 */
export function latestQueryData<T>(query: {
  readonly data: T
  readonly isSuccess: boolean
  readonly isRefetchError: boolean
}): T | undefined {
  return query.isSuccess || query.isRefetchError
    ? latest(() => query.data)
    : undefined
}
