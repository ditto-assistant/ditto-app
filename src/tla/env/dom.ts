/**
 * Formal bounded DOM & composer input surface model for TLA-ts specs.
 *
 * Captures browser DOM states that trigger real races in ditto-app:
 * element mount/detach across layout swaps, IME composition open/commit,
 * focus transitions, and scroll-anchor pinning.
 */

export type FormalScrollAnchor = "bottom" | "detached"
export type FormalVisibilityState = "visible" | "hidden"

export class FormalDomSurface {
  mounted: boolean
  focused: boolean
  composing: boolean
  hasContent: boolean
  scrollAnchor: FormalScrollAnchor
  visibilityState: FormalVisibilityState

  constructor() {
    this.mounted = true
    this.focused = false
    this.composing = false
    this.hasContent = false
    this.scrollAnchor = "bottom"
    this.visibilityState = "visible"
  }

  mount(): void {
    this.mounted = true
  }

  /** Detaching a DOM subtree clears focus and cancels open IME composition. */
  unmount(): void {
    this.mounted = false
    this.focused = false
    this.composing = false
  }

  focus(): void {
    if (!this.mounted) return
    this.focused = true
  }

  blur(): void {
    this.focused = false
    this.composing = false
  }

  typeText(): void {
    if (!this.mounted) return
    this.hasContent = true
  }

  clearText(): void {
    this.hasContent = false
    this.composing = false
  }

  compositionStart(): void {
    if (!this.mounted || !this.focused) return
    this.composing = true
  }

  compositionEnd(keepsContent: boolean): void {
    if (!this.composing) return
    this.composing = false
    if (keepsContent) this.hasContent = true
  }

  setScrollAnchor(anchor: FormalScrollAnchor): void {
    this.scrollAnchor = anchor
  }

  setVisibility(state: FormalVisibilityState): void {
    this.visibilityState = state
  }
}

export interface FormalObserverRecord {
  kind: string
  target: number
  flag: boolean
}

/**
 * Bounded browser observer delivery queue (`IntersectionObserver`,
 * `MutationObserver`, `ResizeObserver`) for TLA-ts specs.
 *
 * Models the real browser behavior where an observer record queued before
 * `unobserve()` / cleanup can still be delivered to the observer callback
 * unless the observer itself was `disconnect()`ed.
 */
export class FormalObserverQueue {
  pending: FormalObserverRecord[]
  enqueuedCount: number
  maxEvents: number

  constructor(maxEvents = 4) {
    this.pending = []
    this.enqueuedCount = 0
    this.maxEvents = maxEvents
  }

  enqueue(kind: string, target: number, flag: boolean): boolean {
    if (this.enqueuedCount >= this.maxEvents) return false
    this.enqueuedCount = this.enqueuedCount + 1
    this.pending.push({ kind, target, flag })
    return true
  }

  deliverNext(kind: string): FormalObserverRecord | null {
    for (let i = 0; i < this.pending.length; i++) {
      if (this.pending[i].kind === kind) {
        const rec = this.pending[i]
        this.pending.splice(i, 1)
        return rec
      }
    }
    return null
  }

  clearKind(kind: string): void {
    const kept: FormalObserverRecord[] = []
    for (let i = 0; i < this.pending.length; i++) {
      if (this.pending[i].kind !== kind) kept.push(this.pending[i])
    }
    this.pending = kept
  }

  clearKindForTarget(kind: string, target: number): void {
    const kept: FormalObserverRecord[] = []
    for (let i = 0; i < this.pending.length; i++) {
      const rec = this.pending[i]
      if (rec.kind !== kind || rec.target !== target) kept.push(rec)
    }
    this.pending = kept
  }

  hasPending(kind: string): boolean {
    for (let i = 0; i < this.pending.length; i++) {
      if (this.pending[i].kind === kind) return true
    }
    return false
  }
}
