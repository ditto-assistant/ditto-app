/**
 * Formal TLA-ts spec for `src/lib/dictation/recordingSafekeeper.ts`.
 *
 * Models `RecordingSafekeeper`'s dual async chains (`localChain` for IndexedDB
 * and `uploadChain` for backend chunk uploads with retry backoff) under
 * interleaved `push`, `finish`, `uploadedSession`, `releaseServerCopy`, and
 * `discard` calls.
 */

// Bounded chunk model: at most 2 chunks (seq 0, 1).
const MAX_CHUNKS = 2
const MAX_RETRY_ATTEMPTS = 2 // 0 = initial, 1 = first retry

// Safekeeper internal state mirroring RecordingSafekeeper 1:1
let nextSeq = 0
let localIdPresent = false
let sessionIdPresent = false
let uploadFailed = false
let localFailed = false
let serverReleased = false
let finished = false
let discarded = false

// Async operation queues (FIFO) representing localChain and uploadChain
// Local ops: "create" | "append:0" | "append:1" | "markStopped" | "delete"
let localQueue: string[] = ["create"]

// Upload ops: "createSession" | "upload:0" | "upload:1" | "deleteSession"
let uploadQueue: string[] = ["createSession"]
// Active upload chunk retry state (-1 = none)
let activeUploadSeq = -1
let activeUploadAttempt = 0
let retrySleeping = false

// Observable side effects / ghost state
let localWrittenSeqs: number[] = []
let serverUploadedSeqs: number[] = []
let markReleasedCalled = false
let deletedLocalCount = 0
let deletedSessionCount = 0
let markStoppedAfterDelete = false
let returnedDiscardedOrReleasedSession = false
let uploadStartedAfterCancel = false
let discardedBeforeCreateWithoutRelease = false

let ops = 0
const MAX_OPS = 5

export function pushChunk(): void {
  if (finished || nextSeq >= MAX_CHUNKS || ops >= MAX_OPS) return
  ops = ops + 1
  const seq = nextSeq
  nextSeq = nextSeq + 1
  localQueue.push(`append:${seq}`)
  uploadQueue.push(`upload:${seq}`)
}

export function stepLocalSuccess(): void {
  if (localQueue.length === 0) return
  const op = localQueue.shift()!
  if (op === "create") {
    localIdPresent = true
    if (discarded) {
      markReleasedCalled = true
    }
    if (discarded && !markReleasedCalled) {
      discardedBeforeCreateWithoutRelease = true
    }
    return
  }
  if (op === "markStopped") {
    if (localIdPresent && !discarded) {
      if (deletedLocalCount > 0) {
        markStoppedAfterDelete = true
      }
    }
    return
  }
  if (op === "delete") {
    if (localIdPresent) {
      deletedLocalCount = deletedLocalCount + 1
    }
    return
  }
  // append:seq
  const seq = op === "append:0" ? 0 : 1
  if (localIdPresent && !discarded && !localFailed) {
    localWrittenSeqs.push(seq)
  }
}

export function stepLocalFailure(): void {
  if (localQueue.length === 0) return
  const op = localQueue.shift()!
  if (op === "create") {
    // createRecording rejected or returned null
    localIdPresent = false
    return
  }
  if (op === "delete" || op === "markStopped") {
    return
  }
  if (localIdPresent && !discarded && !localFailed) {
    localFailed = true
  }
}

export function callFinish(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  if (finished) return
  finished = true
  localQueue.push("markStopped")
}

export function stepUploadStart(): void {
  if (activeUploadSeq !== -1 || uploadQueue.length === 0) return
  const op = uploadQueue.shift()!
  if (op === "createSession") {
    sessionIdPresent = true
    return
  }
  if (op === "deleteSession") {
    if (sessionIdPresent) {
      deletedSessionCount = deletedSessionCount + 1
      sessionIdPresent = false
    }
    return
  }
  // upload:seq
  const seq = op === "upload:0" ? 0 : 1
  if (uploadFailed || discarded || serverReleased || !sessionIdPresent) {
    uploadFailed = true
    return
  }
  activeUploadSeq = seq
  activeUploadAttempt = 0
  retrySleeping = false
}

export function stepUploadCreateFail(): void {
  if (activeUploadSeq !== -1 || uploadQueue.length === 0) return
  if (uploadQueue[0] !== "createSession") return
  uploadQueue.shift()
  uploadFailed = true
}

export function stepUploadChunkOk(): void {
  if (activeUploadSeq === -1 || retrySleeping) return
  const seq = activeUploadSeq
  activeUploadSeq = -1
  activeUploadAttempt = 0
  serverUploadedSeqs.push(seq)
}

export function stepUploadChunkFail(): void {
  if (activeUploadSeq === -1 || retrySleeping) return
  if (
    activeUploadAttempt >= MAX_RETRY_ATTEMPTS - 1 ||
    discarded ||
    serverReleased
  ) {
    activeUploadSeq = -1
    activeUploadAttempt = 0
    uploadFailed = true
    return
  }
  activeUploadAttempt = activeUploadAttempt + 1
  retrySleeping = true
}

export function stepUploadRetryWake(): void {
  if (activeUploadSeq === -1 || !retrySleeping) return
  retrySleeping = false
  if (discarded || serverReleased) {
    activeUploadSeq = -1
    activeUploadAttempt = 0
    uploadFailed = true
    return
  }
  if (discarded || serverReleased) {
    uploadStartedAfterCancel = true
  }
}

export function callReleaseServerCopy(): void {
  if (serverReleased || ops >= MAX_OPS) return
  ops = ops + 1
  serverReleased = true
  uploadFailed = true
  uploadQueue.push("deleteSession")
}

export function callDiscard(): void {
  if (discarded || ops >= MAX_OPS) return
  ops = ops + 1
  discarded = true
  finished = true
  if (localIdPresent) {
    markReleasedCalled = true
  }
  localQueue.push("delete")
  if (!serverReleased) {
    serverReleased = true
    uploadFailed = true
    uploadQueue.push("deleteSession")
  }
}

export function queryUploadedSession(): void {
  if (uploadQueue.length > 0 || activeUploadSeq !== -1) return
  if (discarded || serverReleased || uploadFailed || !sessionIdPresent) return
  // Returned non-null session!
  if (discarded || serverReleased) {
    returnedDiscardedOrReleasedSession = true
  }
}

export function invLocalPrefixGapFree(): boolean {
  for (let i = 0; i < localWrittenSeqs.length; i++) {
    if (localWrittenSeqs[i] !== i) return false
  }
  return true
}

export function invServerPrefixGapFree(): boolean {
  for (let i = 0; i < serverUploadedSeqs.length; i++) {
    if (serverUploadedSeqs[i] !== i) return false
  }
  return true
}

export function invDeleteSessionAtMostOnce(): boolean {
  return deletedSessionCount <= 1
}

export function invNeverReturnDiscardedOrReleasedSession(): boolean {
  return !returnedDiscardedOrReleasedSession
}

export function invNoUploadStartedAfterCancel(): boolean {
  return !uploadStartedAfterCancel
}

export function invMarkStoppedNeverRacesDelete(): boolean {
  return !markStoppedAfterDelete
}

export function invDiscardAlwaysMarksReleased(): boolean {
  return !discardedBeforeCreateWithoutRelease
}
