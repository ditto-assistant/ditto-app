/**
 * Formal bounded network model for TLA-ts specs.
 *
 * Represents in-flight HTTP / WebSocket requests as an unordered bag so TLC
 * explores out-of-order settlement, dropped responses, 409/5xx failures,
 * request aborts, and online/offline transitions.
 *
 * Settled and aborted requests are removed from `pending` to keep TLC state
 * fingerprints compact while `sentCount` enforces the total-request bound.
 */

export interface FormalRequest {
  id: number
  kind: string
  seq: number
  payload: string
}

export class FormalNetwork {
  online: boolean
  sentCount: number
  pending: FormalRequest[]
  maxRequests: number

  constructor(maxRequests = 4) {
    this.online = true
    this.sentCount = 0
    this.pending = []
    this.maxRequests = maxRequests
  }

  setOnline(next: boolean): void {
    this.online = next
  }

  toggleOnline(): void {
    this.online = !this.online
  }

  /** Enqueue an in-flight request; returns 0 when the model bound is reached. */
  send(kind: string, seq: number, payload: string): number {
    if (this.sentCount >= this.maxRequests) return 0
    this.sentCount = this.sentCount + 1
    const id = this.sentCount
    this.pending.push({
      id,
      kind,
      seq,
      payload,
    })
    return id
  }

  /** Abort an in-flight request (like `AbortController.abort()`). */
  abort(id: number): boolean {
    for (let i = 0; i < this.pending.length; i++) {
      if (this.pending[i].id === id) {
        this.pending.splice(i, 1)
        return true
      }
    }
    return false
  }

  /** Remove and return a pending request on settlement, or null if not pending. */
  settle(id: number): FormalRequest | null {
    for (let i = 0; i < this.pending.length; i++) {
      const req = this.pending[i]
      if (req.id === id) {
        this.pending.splice(i, 1)
        return req
      }
    }
    return null
  }

  pendingCount(): number {
    return this.pending.length
  }

  hasPending(id: number): boolean {
    for (let i = 0; i < this.pending.length; i++) {
      if (this.pending[i].id === id) return true
    }
    return false
  }
}
