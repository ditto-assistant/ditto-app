/**
 * Formal bounded Web Locks API (`navigator.locks`) model for TLA-ts specs.
 *
 * Models exclusive lock acquisition, asynchronous grant ordering, release,
 * unavailability (browsers/contexts without `navigator.locks`), and
 * `navigator.locks.query()` snapshots of currently held locks.
 *
 * Released requests are removed from `requests` to keep TLC state fingerprints
 * compact while `nextId` enforces the total-request bound.
 */

export type FormalLockState = "queued" | "held"

export interface FormalLockRequest {
  id: number
  name: string
  state: FormalLockState
}

export class FormalWebLocks {
  available: boolean
  nextId: number
  maxRequests: number
  requests: FormalLockRequest[]

  constructor(maxRequests = 4, available = true) {
    this.available = available
    this.nextId = 0
    this.maxRequests = maxRequests
    this.requests = []
  }

  setAvailable(next: boolean): void {
    this.available = next
  }

  /** Enqueue an exclusive lock request; returns 0 if unavailable or bound reached. */
  request(name: string): number {
    if (!this.available || this.nextId >= this.maxRequests) return 0
    this.nextId = this.nextId + 1
    const id = this.nextId
    this.requests.push({
      id,
      name,
      state: "queued",
    })
    return id
  }

  /** Grant a queued exclusive lock request iff no other request holds `name`. */
  grant(id: number): boolean {
    let targetIndex = -1
    for (let i = 0; i < this.requests.length; i++) {
      if (this.requests[i].id === id) {
        targetIndex = i
        break
      }
    }
    if (targetIndex < 0) return false
    const target = this.requests[targetIndex]
    if (target.state !== "queued") return false
    for (let i = 0; i < this.requests.length; i++) {
      if (
        this.requests[i].name === target.name &&
        this.requests[i].state === "held"
      ) {
        return false
      }
    }
    this.requests[targetIndex] = {
      id: target.id,
      name: target.name,
      state: "held",
    }
    return true
  }

  /** Release a held lock or cancel a queued lock request by id. */
  release(id: number): boolean {
    for (let i = 0; i < this.requests.length; i++) {
      if (this.requests[i].id === id) {
        this.requests.splice(i, 1)
        return true
      }
    }
    return false
  }

  /** Whether any request currently holds `name`. */
  isHeld(name: string): boolean {
    for (let i = 0; i < this.requests.length; i++) {
      if (this.requests[i].name === name && this.requests[i].state === "held") {
        return true
      }
    }
    return false
  }

  /** Whether a specific request id is currently held. */
  isRequestHeld(id: number): boolean {
    for (let i = 0; i < this.requests.length; i++) {
      if (this.requests[i].id === id && this.requests[i].state === "held") {
        return true
      }
    }
    return false
  }

  /** Whether a specific request id is still queued (not yet granted). */
  isRequestQueued(id: number): boolean {
    for (let i = 0; i < this.requests.length; i++) {
      if (this.requests[i].id === id && this.requests[i].state === "queued") {
        return true
      }
    }
    return false
  }

  /** Snapshot of held lock names (models `navigator.locks.query()`). */
  heldNames(): string[] {
    const names: string[] = []
    for (let i = 0; i < this.requests.length; i++) {
      if (this.requests[i].state === "held") {
        names.push(this.requests[i].name)
      }
    }
    return names
  }

  heldCount(): number {
    let count = 0
    for (let i = 0; i < this.requests.length; i++) {
      if (this.requests[i].state === "held") count = count + 1
    }
    return count
  }

  pendingCount(): number {
    return this.requests.length
  }
}
