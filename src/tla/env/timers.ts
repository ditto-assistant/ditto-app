/**
 * Formal bounded timer table for TLA-ts specs.
 *
 * Models browser/Node timers with explicit clock jitter: a timer armed with a
 * deadline can fire at or after expiry, or be delayed behind other callbacks
 * while `clock` advances past its deadline (capturing event-loop jitter races).
 *
 * Fired and cancelled timers are removed from `timers` to keep TLC state
 * fingerprints compact while `scheduledCount` enforces the total-timer bound.
 */

export interface FormalTimer {
  id: number
  tag: string
  dueAt: number
}

export class FormalTimers {
  clock: number
  scheduledCount: number
  timers: FormalTimer[]
  maxClock: number
  maxTimers: number

  constructor(maxClock = 3, maxTimers = 3) {
    this.clock = 0
    this.scheduledCount = 0
    this.timers = []
    this.maxClock = maxClock
    this.maxTimers = maxTimers
  }

  /** Advance wall-clock time without automatically firing overdue timers. */
  tick(): boolean {
    if (this.clock >= this.maxClock) return false
    this.clock = this.clock + 1
    return true
  }

  /** Arm a bounded timer that becomes eligible once `clock >= clock + delay`. */
  schedule(tag: string, delay: number): number {
    if (this.scheduledCount >= this.maxTimers) return 0
    this.scheduledCount = this.scheduledCount + 1
    const id = this.scheduledCount
    this.timers.push({
      id,
      tag,
      dueAt: this.clock + delay,
    })
    return id
  }

  /** Cancel a scheduled timer by id. */
  cancel(id: number): boolean {
    for (let i = 0; i < this.timers.length; i++) {
      if (this.timers[i].id === id) {
        this.timers.splice(i, 1)
        return true
      }
    }
    return false
  }

  /** Cancel every active timer matching `tag`. */
  cancelTag(tag: string): void {
    const kept: FormalTimer[] = []
    for (let i = 0; i < this.timers.length; i++) {
      if (this.timers[i].tag !== tag) kept.push(this.timers[i])
    }
    this.timers = kept
  }

  /** Fire the first active overdue timer matching `tag`, if any. */
  fireDue(tag: string): number {
    for (let i = 0; i < this.timers.length; i++) {
      const entry = this.timers[i]
      if (entry.tag === tag && this.clock >= entry.dueAt) {
        this.timers.splice(i, 1)
        return entry.id
      }
    }
    return 0
  }

  hasActive(tag: string): boolean {
    for (let i = 0; i < this.timers.length; i++) {
      if (this.timers[i].tag === tag) return true
    }
    return false
  }

  activeCount(): number {
    return this.timers.length
  }
}

export interface FormalRafEntry {
  id: number
  tag: string
  token: number
}

/**
 * Bounded `requestAnimationFrame` queue for TLA-ts specs.
 *
 * Captures browser animation-frame callbacks that can interleave with DOM
 * events, observers, timers, and `dispose()` calls. Each entry carries a `tag`
 * and an optional generation `token` (e.g. `restoreRunId`) so specs can model
 * stale-callback guards faithfully while keeping state fingerprints compact.
 */
export class FormalRafQueue {
  scheduledCount: number
  pending: FormalRafEntry[]
  maxCallbacks: number

  constructor(maxCallbacks = 4) {
    this.scheduledCount = 0
    this.pending = []
    this.maxCallbacks = maxCallbacks
  }

  request(tag: string, token = 0): number {
    if (this.scheduledCount >= this.maxCallbacks) return 0
    this.scheduledCount = this.scheduledCount + 1
    const id = this.scheduledCount
    this.pending.push({ id, tag, token })
    return id
  }

  cancel(id: number): boolean {
    for (let i = 0; i < this.pending.length; i++) {
      if (this.pending[i].id === id) {
        this.pending.splice(i, 1)
        return true
      }
    }
    return false
  }

  cancelTag(tag: string): void {
    const kept: FormalRafEntry[] = []
    for (let i = 0; i < this.pending.length; i++) {
      if (this.pending[i].tag !== tag) kept.push(this.pending[i])
    }
    this.pending = kept
  }

  /** Pop and return the earliest pending frame matching `tag`, or null. */
  fireNext(tag: string): FormalRafEntry | null {
    for (let i = 0; i < this.pending.length; i++) {
      if (this.pending[i].tag === tag) {
        const entry = this.pending[i]
        this.pending.splice(i, 1)
        return entry
      }
    }
    return null
  }

  hasPending(tag: string): boolean {
    for (let i = 0; i < this.pending.length; i++) {
      if (this.pending[i].tag === tag) return true
    }
    return false
  }

  pendingCount(): number {
    return this.pending.length
  }
}
