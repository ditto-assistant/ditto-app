/**
 * Formal bounded Solid 2 / Solid Query v6 reactive runtime model for TLA-ts specs.
 *
 * Models the exact Solid 2 semantics that cause production regressions:
 * - Writes inside an active transition/action stay staged (invisible to the
 *   committed DOM) until the transition commits or `flush()` runs before the
 *   transition starts (see `optimisticMutate.ts`).
 * - `<Suspense>` suspends and detaches child DOM nodes when an async resource
 *   is pending without a fallback/kept snapshot, losing focus/scroll state.
 * - Effect/memo flushes run only on committed state.
 */

export class FormalSolidRuntime {
  /** Committed signal value visible to DOM and effects. */
  committedValue: number
  /** Staged value buffered inside an in-flight Solid transition/action. */
  stagedValue: number
  /** Whether a Solid transition/action (e.g. solid-query v6 mutate()) is active. */
  inTransition: boolean
  /** Whether an async resource read under `<Suspense>` is currently pending. */
  resourcePending: boolean
  /** Whether the `<Suspense>` boundary currently shows fallback (detached children). */
  suspenseDetached: boolean
  /** Count of committed reactive flushes observed by DOM/effects. */
  flushCount: number
  maxFlushes: number

  constructor(maxFlushes = 6) {
    this.committedValue = 0
    this.stagedValue = 0
    this.inTransition = false
    this.resourcePending = false
    this.suspenseDetached = false
    this.flushCount = 0
    this.maxFlushes = maxFlushes
  }

  /** Plain-code signal write: stages if inside a transition, otherwise commits on flush. */
  writeSignal(next: number): void {
    this.stagedValue = next
    if (!this.inTransition) {
      this.committedValue = next
    }
  }

  /** Explicit `flush()` commits staged writes synchronously when outside a transition. */
  flush(): void {
    if (this.inTransition) return
    this.committedValue = this.stagedValue
    if (this.flushCount < this.maxFlushes) {
      this.flushCount = this.flushCount + 1
    }
  }

  /** Enter a Solid transition / solid-query v6 action. */
  beginTransition(): void {
    this.inTransition = true
  }

  /** Complete the active transition, committing staged writes atomically. */
  commitTransition(): void {
    if (!this.inTransition) return
    this.inTransition = false
    this.committedValue = this.stagedValue
    if (this.flushCount < this.maxFlushes) {
      this.flushCount = this.flushCount + 1
    }
  }

  /** Abort/rollback a transition without committing staged writes. */
  rollbackTransition(): void {
    if (!this.inTransition) return
    this.inTransition = false
    this.stagedValue = this.committedValue
  }

  /**
   * Read an async resource under `<Suspense>`.
   * When `hasStaleSnapshot` is false and the resource is pending, `<Suspense>`
   * detaches its children and renders fallback.
   */
  readUnderSuspense(hasStaleSnapshot: boolean): void {
    if (this.resourcePending && !hasStaleSnapshot) {
      this.suspenseDetached = true
    } else if (!this.resourcePending) {
      this.suspenseDetached = false
    }
  }

  startResourceFetch(): void {
    this.resourcePending = true
  }

  resolveResourceFetch(): void {
    this.resourcePending = false
    this.suspenseDetached = false
  }
}
