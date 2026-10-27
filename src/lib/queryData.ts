/**
 * Reads a query's data without suspending or throwing.
 *
 * In solid-query v6 a `.data` read joins Solid's async graph: it suspends into
 * the nearest `<Loading>` while there is nothing to show (forever, for a
 * disabled query with an empty cache) and throws to `<Errored>` on an error
 * with no stale data. Code written for v5 expects `undefined` instead, so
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
