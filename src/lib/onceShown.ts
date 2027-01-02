/**
 * Starts re-reading after a save, once what was saved is on the page.
 *
 * In solid-query v6 a query's `.data` waits for any fetch in flight. A value
 * written to the cache and invalidated in the same turn is therefore not shown
 * until the re-read answers: the page keeps the old value, or doesn't open at
 * all. A mutation's own writes also show only once the mutation has ended. So
 * write the saved value in `onSuccess`, and invalidate through this.
 */
export function onceShown(reread: () => void): void {
  setTimeout(reread, 0)
}
