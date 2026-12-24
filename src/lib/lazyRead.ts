/**
 * On-demand reads for detail the chat does not show until asked (DITTO-2802):
 * a Details list, one tool row's body, the rest of a long answer.
 *
 * Deliberately NOT a query-cache entry. The query cache is persisted to
 * IndexedDB and outlives the component; these reads must not accumulate
 * there, must not be written to disk, and must stop when the reader closes
 * what they opened. Each read lives in its component: one request per key,
 * aborted when the key goes away (collapse), changes, or the owner is
 * disposed (unmount). Reopening reads again, which is bounded by the
 * contract's per-response caps.
 */
import { createEffect, createMemo, createSignal, untrack } from "solid-js"

/** Live counters, read by tests and the large-space harness. */
export const lazyReadStats = { started: 0, settled: 0, aborted: 0, inFlight: 0 }
export function resetLazyReadStats() {
  lazyReadStats.started = 0
  lazyReadStats.settled = 0
  lazyReadStats.aborted = 0
  lazyReadStats.inFlight = 0
}
if (typeof window !== "undefined")
  (
    window as unknown as { __dittoLazyReads?: typeof lazyReadStats }
  ).__dittoLazyReads = lazyReadStats

export type LazyRead<T> = {
  /** The last result (named so it is never mistaken for a query's `.data`). */
  value: () => T | undefined
  /**
   * The key id `value` was read for. While a new key loads, `value` still
   * holds the previous key's result; compare this to tell them apart.
   */
  valueId: () => string | undefined
  error: () => unknown
  loading: () => boolean
}

/**
 * Read `fetcher(key)` while `key()` is defined. `id` names a key for change
 * detection, so a structurally equal key does not refetch.
 */
export function createLazyRead<K, T>(
  key: () => K | undefined,
  id: (key: K) => string,
  fetcher: (key: K, signal: AbortSignal) => Promise<T>,
  onError?: (error: unknown, key: K) => void
): LazyRead<T> {
  const [data, setData] = createSignal<T | undefined>(undefined)
  const [dataId, setDataId] = createSignal<string | undefined>(undefined)
  const [error, setError] = createSignal<unknown>(undefined)
  const [loading, setLoading] = createSignal(false)
  // The key's identity is its id string, compared in a memo: a caller that
  // rebuilds an equal key object (every feed query emission does) must not
  // abort and restart a read. An effect source alone re-ran on each one, and
  // a restarted read at a stale revision fed the 409 reload in a loop.
  // The memo also carries the key itself, so the effect callback never calls
  // `key()`: a key built from component props can run prop getters that
  // create memos, which Solid forbids outside an owner (an effect callback
  // has none) and which crashed the chat feed in dev (DITTO-2860).
  const current = createMemo<{ id: string; value: K } | undefined>(
    () => {
      const value = key()
      return value === undefined ? undefined : { id: id(value), value }
    },
    { equals: (a, b) => a?.id === b?.id }
  )
  createEffect(current, (read) => {
    if (read === undefined) {
      setData(() => undefined)
      setDataId(undefined)
      setError(() => undefined)
      setLoading(false)
      return
    }
    const { id: readId, value } = read
    const controller = new AbortController()
    let settled = false
    lazyReadStats.started++
    lazyReadStats.inFlight++
    setLoading(true)
    setError(() => undefined)
    fetcher(value, controller.signal).then(
      (result) => {
        if (controller.signal.aborted) return
        settled = true
        lazyReadStats.settled++
        lazyReadStats.inFlight--
        setData(() => result)
        setDataId(readId)
        setLoading(false)
      },
      (failure: unknown) => {
        if (controller.signal.aborted) return
        settled = true
        lazyReadStats.settled++
        lazyReadStats.inFlight--
        setError(() => failure)
        setLoading(false)
        onError?.(failure, value)
      }
    )
    return () => {
      if (settled) return
      controller.abort()
      lazyReadStats.aborted++
      lazyReadStats.inFlight--
    }
  })
  return { value: data, valueId: dataId, error, loading }
}

/**
 * True once `element()` has intersected the viewport (latched). Without
 * IntersectionObserver (an old browser, a test DOM) nothing is ever on
 * screen: an element is not called visible on a guess.
 */
export function createSeen(
  element: () => Element | undefined,
  rootMargin = "0px"
): () => boolean {
  const [seen, setSeen] = createSignal(false)
  createEffect(element, (el) => {
    if (!el || untrack(seen) || typeof IntersectionObserver === "undefined")
      return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect()
          setSeen(true)
        }
      },
      { rootMargin, threshold: 0 }
    )
    observer.observe(el)
    return () => observer.disconnect()
  })
  return seen
}
