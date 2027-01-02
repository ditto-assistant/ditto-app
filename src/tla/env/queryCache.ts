/**
 * Formal bounded TanStack Query / Solid Query v6 cache model for TLA-ts specs.
 *
 * Models the subset of `QueryClient`, `QueryCache`, `focusManager`, and
 * `onlineManager` semantics that drive recovery, polling, and queue-cache
 * reconciliation bugs in ditto-app:
 * - Per-query `status` (`pending` | `success` | `error`) and `fetchStatus`
 *   (`idle` | `fetching`), plus `errorKind` (`none` | `connection` | `http`).
 * - Observer attachment (`hasReconnectObserver`) for `shouldFetchOnReconnect()`.
 * - Window focus and browser online state (`focused`, `online`).
 * - Explicit invalidation counts for verifying post-stop / cross-user guards.
 */

export type FormalQueryStatus = "pending" | "success" | "error"
export type FormalFetchStatus = "idle" | "fetching"
export type FormalErrorKind = "none" | "connection" | "http"

export interface FormalQueryEntry {
  id: number
  status: FormalQueryStatus
  fetchStatus: FormalFetchStatus
  errorKind: FormalErrorKind
  hasReconnectObserver: boolean
  dataVersion: number
  invalidationCount: number
}

export class FormalQueryCache {
  focused: boolean
  online: boolean
  queries: FormalQueryEntry[]
  maxInvalidations: number

  constructor(maxInvalidations = 6) {
    this.focused = true
    this.online = true
    this.queries = []
    this.maxInvalidations = maxInvalidations
  }

  addQuery(hasReconnectObserver = true): number {
    const id = this.queries.length + 1
    this.queries.push({
      id,
      status: "success",
      fetchStatus: "idle",
      errorKind: "none",
      hasReconnectObserver,
      dataVersion: 1,
      invalidationCount: 0,
    })
    return id
  }

  setFocused(next: boolean): void {
    this.focused = next
  }

  setOnline(next: boolean): void {
    this.online = next
  }

  setReconnectObserver(index: number, attached: boolean): void {
    if (index < 0 || index >= this.queries.length) return
    this.queries[index].hasReconnectObserver = attached
  }

  startFetch(index: number): void {
    if (index < 0 || index >= this.queries.length) return
    this.queries[index].fetchStatus = "fetching"
  }

  resolveSuccess(index: number, dataVersion: number): void {
    if (index < 0 || index >= this.queries.length) return
    const entry = this.queries[index]
    entry.status = "success"
    entry.fetchStatus = "idle"
    entry.errorKind = "none"
    entry.dataVersion = dataVersion
  }

  resolveError(index: number, errorKind: FormalErrorKind): void {
    if (index < 0 || index >= this.queries.length) return
    const entry = this.queries[index]
    entry.status = "error"
    entry.fetchStatus = "idle"
    entry.errorKind = errorKind
  }

  invalidate(index: number): void {
    if (index < 0 || index >= this.queries.length) return
    const entry = this.queries[index]
    if (entry.invalidationCount < this.maxInvalidations) {
      entry.invalidationCount = entry.invalidationCount + 1
    }
  }

  isConnectionRetryEligible(index: number): boolean {
    if (index < 0 || index >= this.queries.length) return false
    const entry = this.queries[index]
    return (
      entry.status === "error" &&
      entry.fetchStatus === "idle" &&
      entry.errorKind === "connection" &&
      entry.hasReconnectObserver
    )
  }
}
