/**
 * Formal TLA-ts spec for `src/lib/chatSocketBridge.ts`.
 *
 * Models `createQueryInvalidationQueue` (coalescing, single-flight wave
 * execution, re-enqueued keys during an in-flight wave, and `dispose()`
 * fencing) composed with `planStreamEvent` local-echo suppression and terminal
 * rehydration.
 */

import { FormalNetwork } from "../tla/env/network.ts"

const net = new FormalNetwork(4)

let disposed = false
let scheduled = false
let running = false

// Pending coalesced keys (bounded to two distinct keys: "feed" and "queue").
let pendingFeed = false
let pendingQueue = false

// In-flight wave tracking.
let waveId = 0
let waveHasFeed = false
let waveHasQueue = false

// Stream echo / rehydration tracking.
let localSendActive = false
let suppressedEchoCount = 0
let rehydratedRemoteCount = 0

// Monotonic version counters: each enqueue bumps a key's desired version;
// starting a wave captures the version it will fetch; completing commits it.
let feedDesiredVersion = 0
let feedInFlightVersion = 0
let feedSyncedVersion = 0

let queueDesiredVersion = 0
let queueInFlightVersion = 0
let queueSyncedVersion = 0

let waveStartedAfterDispose = false
let concurrentWaveViolation = false

let ops = 0
const MAX_OPS = 4

export function enqueueFeed(): void {
  if (ops >= MAX_OPS || disposed) return
  ops = ops + 1
  feedDesiredVersion = feedDesiredVersion + 1
  pendingFeed = true
  if (!running && !scheduled) {
    scheduled = true
  }
}

export function enqueueQueue(): void {
  if (ops >= MAX_OPS || disposed) return
  ops = ops + 1
  queueDesiredVersion = queueDesiredVersion + 1
  pendingQueue = true
  if (!running && !scheduled) {
    scheduled = true
  }
}

export function runMicrotaskFlush(): void {
  if (!scheduled) return
  scheduled = false
  if (disposed || running) return
  if (!pendingFeed && !pendingQueue) return
  const reqId = net.send("invalidate-wave", ops, "wave")
  if (reqId === 0) return
  if (disposed) {
    waveStartedAfterDispose = true
  }
  if (running) {
    concurrentWaveViolation = true
  }
  running = true
  waveId = reqId
  waveHasFeed = pendingFeed
  waveHasQueue = pendingQueue
  if (pendingFeed) {
    feedInFlightVersion = feedDesiredVersion
    pendingFeed = false
  }
  if (pendingQueue) {
    queueInFlightVersion = queueDesiredVersion
    pendingQueue = false
  }
}

export function finishWave(): void {
  if (!running || waveId === 0) return
  const req = net.settle(waveId)
  if (!req) return
  waveId = 0
  if (waveHasFeed) {
    feedSyncedVersion = feedInFlightVersion
    waveHasFeed = false
  }
  if (waveHasQueue) {
    queueSyncedVersion = queueInFlightVersion
    waveHasQueue = false
  }
  // Matches the `while (!disposed && pending.size > 0)` loop in `flush()`.
  if (!disposed && (pendingFeed || pendingQueue)) {
    const nextId = net.send("invalidate-wave", ops, "wave-loop")
    if (nextId !== 0) {
      if (disposed) {
        waveStartedAfterDispose = true
      }
      waveId = nextId
      waveHasFeed = pendingFeed
      waveHasQueue = pendingQueue
      if (pendingFeed) {
        feedInFlightVersion = feedDesiredVersion
        pendingFeed = false
      }
      if (pendingQueue) {
        queueInFlightVersion = queueDesiredVersion
        pendingQueue = false
      }
      return
    }
  }
  running = false
}

export function disposeQueue(): void {
  if (ops >= MAX_OPS || disposed) return
  ops = ops + 1
  disposed = true
  pendingFeed = false
  pendingQueue = false
}

export function startLocalSend(): void {
  if (ops >= MAX_OPS || localSendActive) return
  ops = ops + 1
  localSendActive = true
}

export function receiveStreamTerminal(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  // Matches `planStreamEvent`: local echo is suppressed; remote terminal rehydrates.
  if (localSendActive) {
    suppressedEchoCount = suppressedEchoCount + 1
    localSendActive = false
  } else {
    rehydratedRemoteCount = rehydratedRemoteCount + 1
    if (!disposed) {
      feedDesiredVersion = feedDesiredVersion + 1
      pendingFeed = true
      if (!running && !scheduled) {
        scheduled = true
      }
    }
  }
}

export function invSingleFlightWave(): boolean {
  return !concurrentWaveViolation && net.pendingCount() <= 1
}

export function invDisposedHasNoPendingKeys(): boolean {
  return !disposed || (!pendingFeed && !pendingQueue)
}

export function invNoWaveStartedAfterDispose(): boolean {
  return !waveStartedAfterDispose
}

export function invIdleQueueHasConverged(): boolean {
  if (disposed || running || scheduled || pendingFeed || pendingQueue) {
    return true
  }
  return (
    feedSyncedVersion === feedDesiredVersion &&
    queueSyncedVersion === queueDesiredVersion
  )
}

export function invEchoAndRehydrateCountsBounded(): boolean {
  return suppressedEchoCount + rehydratedRemoteCount <= MAX_OPS
}
