/**
 * Formal bounded Service Worker registration model for TLA-ts specs.
 *
 * Models a single `ServiceWorkerRegistration` with bounded worker IDs,
 * `installing` / `waiting` / `active` slots, the page's initial `runningId`
 * controller, worker redundancy transitions, and the outgoing-worker fetch
 * abandonment protocol (`DITTO_ABANDON_FETCHES` / `DITTO_RESUME_FETCHES`).
 */

export type FormalWorkerState =
  | "none"
  | "installing"
  | "installed"
  | "activated"
  | "redundant"

export class FormalServiceWorker {
  nextWorkerId: number
  maxWorkers: number
  /** The controller worker that served this page at boot. */
  runningId: number
  /** Currently active registration worker (may differ from runningId if another tab updated). */
  activeId: number
  /** Currently waiting worker (state = "installed"), or 0 if none. */
  waitingId: number
  /** Currently installing worker (state = "installing"), or 0 if none. */
  installingId: number
  /** Worker ID that currently has fetches abandoned (0 if none). */
  fetchesAbandonedId: number
  /** States indexed by worker ID (0 is unused sentinel). */
  states: FormalWorkerState[]

  constructor(maxWorkers = 4) {
    this.nextWorkerId = 1
    this.maxWorkers = maxWorkers
    this.runningId = 1
    this.activeId = 1
    this.waitingId = 0
    this.installingId = 0
    this.fetchesAbandonedId = 0
    this.states = ["none", "activated"]
  }

  stateOf(workerId: number): FormalWorkerState {
    if (workerId <= 0 || workerId >= this.states.length) return "none"
    return this.states[workerId]
  }

  /** Start downloading a new worker build into `installing`. */
  deployInstalling(): number {
    if (this.nextWorkerId >= this.maxWorkers) return 0
    if (this.installingId !== 0) {
      this.states[this.installingId] = "redundant"
    }
    this.nextWorkerId = this.nextWorkerId + 1
    const id = this.nextWorkerId
    this.states.push("installing")
    this.installingId = id
    return id
  }

  /** Promote `installing` -> `waiting` (marking any prior waiting worker redundant). */
  finishInstall(): number {
    if (this.installingId === 0) return 0
    const id = this.installingId
    this.installingId = 0
    if (this.waitingId !== 0) {
      this.states[this.waitingId] = "redundant"
    }
    this.states[id] = "installed"
    this.waitingId = id
    return id
  }

  /** Mark a worker redundant (e.g. superseded or install aborted). */
  markRedundant(workerId: number): boolean {
    if (workerId <= 0 || workerId >= this.states.length) return false
    if (this.states[workerId] === "redundant") return false
    this.states[workerId] = "redundant"
    if (this.installingId === workerId) this.installingId = 0
    if (this.waitingId === workerId) this.waitingId = 0
    if (this.activeId === workerId) this.activeId = 0
    if (this.fetchesAbandonedId === workerId) this.fetchesAbandonedId = 0
    return true
  }

  /** Activate a waiting worker, retiring the previous active worker. */
  activateWorker(workerId: number): boolean {
    if (workerId <= 0 || this.waitingId !== workerId) return false
    if (this.activeId !== 0 && this.activeId !== workerId) {
      this.states[this.activeId] = "redundant"
      if (this.fetchesAbandonedId === this.activeId) {
        this.fetchesAbandonedId = 0
      }
    }
    this.waitingId = 0
    this.activeId = workerId
    this.states[workerId] = "activated"
    return true
  }

  /** Model `outgoing.postMessage({ type: "DITTO_ABANDON_FETCHES" })`. */
  abandonFetches(workerId: number): void {
    if (workerId <= 0 || workerId !== this.activeId) return
    this.fetchesAbandonedId = workerId
  }

  /** Model `outgoing.postMessage({ type: "DITTO_RESUME_FETCHES" })`. */
  resumeFetches(workerId: number): void {
    if (workerId <= 0) return
    if (this.fetchesAbandonedId === workerId) {
      this.fetchesAbandonedId = 0
    }
  }

  isActiveFetchesAbandoned(): boolean {
    return this.activeId !== 0 && this.fetchesAbandonedId === this.activeId
  }
}
