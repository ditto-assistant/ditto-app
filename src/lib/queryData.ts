import { deep } from "solid-js"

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
 * `deep()` for optional query data. Solid 2's `deep` throws on `undefined`,
 * which is exactly what `queryData` returns before a query has data, so a
 * `deep(queryData(query))` crashed every surface that rendered before its
 * first answer.
 */
export function deepData<T>(value: T | undefined): T | undefined {
  return value === undefined ? undefined : deep(value)
}
