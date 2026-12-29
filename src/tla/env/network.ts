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

export type FormalWebSocketState = "idle" | "connecting" | "open" | "closed"

/**
 * Bounded WebSocket transport model for TLA-ts specs.
 *
 * Captures socket handshake progression (`connecting` -> `open` -> `closed`),
 * bounded outbound frame recording, send failure faults, unexpected transport
 * drops, and client-initiated close.
 */
export class FormalWebSocket {
  state: FormalWebSocketState
  sentFrames: string[]
  maxFrames: number
  closedByClient: boolean

  constructor(maxFrames = 6) {
    this.state = "idle"
    this.sentFrames = []
    this.maxFrames = maxFrames
    this.closedByClient = false
  }

  connect(): boolean {
    if (this.state !== "idle") return false
    this.state = "connecting"
    this.closedByClient = false
    return true
  }

  open(): boolean {
    if (this.state !== "connecting") return false
    this.state = "open"
    return true
  }

  isOpen(): boolean {
    return this.state === "open"
  }

  send(frame: string): boolean {
    if (this.state !== "open") return false
    if (this.sentFrames.length >= this.maxFrames) return false
    this.sentFrames.push(frame)
    return true
  }

  clientClose(): void {
    this.closedByClient = true
    this.state = "closed"
  }

  transportDrop(): boolean {
    if (this.state !== "connecting" && this.state !== "open") return false
    this.state = "closed"
    return true
  }
}
