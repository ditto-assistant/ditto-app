/**
 * Formal TLA-ts spec for `src/lib/dictation/elevenLabsRealtimeClient.ts`.
 *
 * Models `ElevenLabsRealtimeClient` over `FormalWebSocket` + `FormalTimers`:
 * - Pre-`session_started` audio buffering with strict overflow fail
 * - Single-shot `previous_text` on the first wire chunk
 * - `connectTimeoutMs` and `commitAndClose(timeoutMs)` timer races
 * - Concurrent / reentrant `commitAndClose()`, `onSessionStarted`, and
 *   `onCommittedTranscript` callback interleavings
 * - Non-fatal commit errors (`insufficient_audio_activity`, `commit_throttled`)
 *   and unexpected transport drops
 */

import { FormalWebSocket } from "../../tla/env/network.ts"
import { FormalTimers } from "../../tla/env/timers.ts"

const ws = new FormalWebSocket(6)
const timers = new FormalTimers(3, 4)
const MAX_BUFFERED_CHUNKS = 2

let sessionStarted = false
let firstChunkSent = false
let closingExpected = false
let committing = false
let closed = false

// Buffered audio chunks: sequence of chunk IDs (1..3)
let bufferedChunks: number[] = []
// Track whether buffered chunk carries previousText (bitmask by chunk id)
let chunkHasPrevText = 0
let nextChunkId = 0

let connectTimerId = 0
let commitTimerId = 0
let hasCommitResolver = false

// Ghost / safety trackers
let commitWaiterLeaked = false
let audioOutOfOrder = false
let lastDispatchedChunkId = 0
let prevTextSentCount = 0
let prevTextOnNonFirst = false
let audioSentAfterFinalCommit = false
let commitDispatched = false
let committedTranscriptLostAck = false
let lastCommitOutcome = 0 // 0 = pending/none, 1 = true, -1 = false

let ops = 0
const MAX_OPS = 5

function clearConnectTimer(): void {
  if (connectTimerId !== 0) {
    timers.cancel(connectTimerId)
    connectTimerId = 0
  }
}

function resolveCommitWaiter(ack: boolean): void {
  if (commitTimerId !== 0) {
    timers.cancel(commitTimerId)
    commitTimerId = 0
  }
  if (hasCommitResolver) {
    hasCommitResolver = false
    lastCommitOutcome = ack ? 1 : -1
  }
}

function closeClient(): void {
  clearConnectTimer()
  resolveCommitWaiter(false)
  closingExpected = true
  closed = true
  sessionStarted = false
  bufferedChunks = []
  if (ws.state !== "idle") {
    ws.clientClose()
  }
}

function failClient(): void {
  if (closed) return
  clearConnectTimer()
  resolveCommitWaiter(false)
  closed = true
  sessionStarted = false
  bufferedChunks = []
  if (ws.state !== "idle") {
    ws.clientClose()
  }
}

function dispatchChunk(chunkId: number, isCommit: boolean): void {
  if (!ws.isOpen()) return
  const hasPrev = !isCommit && (chunkHasPrevText & (1 << chunkId)) !== 0
  if (!firstChunkSent && hasPrev) {
    prevTextSentCount = prevTextSentCount + 1
    if (ws.sentFrames.length > 0) {
      prevTextOnNonFirst = true
    }
  }
  firstChunkSent = true
  if (isCommit) {
    commitDispatched = true
    ws.send("commit")
  } else {
    if (commitDispatched) {
      audioSentAfterFinalCommit = true
    }
    if (chunkId < lastDispatchedChunkId) {
      audioOutOfOrder = true
    }
    lastDispatchedChunkId = chunkId
    ws.send("audio")
  }
}

function flushBufferedChunks(): void {
  if (bufferedChunks.length === 0) return
  const pending = bufferedChunks
  bufferedChunks = []
  for (let i = 0; i < pending.length; i++) {
    if (closed) break
    dispatchChunk(pending[i], false)
  }
}

function sendChunkInternal(withPrevText: boolean): void {
  if (closed || committing) return
  if (nextChunkId >= 3) return
  nextChunkId = nextChunkId + 1
  const id = nextChunkId
  if (withPrevText) {
    chunkHasPrevText = chunkHasPrevText | (1 << id)
  }
  if (!sessionStarted || !ws.isOpen()) {
    if (bufferedChunks.length >= MAX_BUFFERED_CHUNKS) {
      failClient()
      return
    }
    bufferedChunks.push(id)
    return
  }
  dispatchChunk(id, false)
}

export function connect(): void {
  if (ws.state !== "idle" || closed) return
  if (ops >= MAX_OPS) return
  ops = ops + 1
  ws.connect()
  connectTimerId = timers.schedule("connect", 2)
}

export function socketOpens(): void {
  if (ws.state !== "connecting") return
  ws.open()
}

export function sendAudioWithPrevText(): void {
  if (ws.state === "idle" || closed || ops >= MAX_OPS) return
  ops = ops + 1
  sendChunkInternal(true)
}

export function sendAudioPlain(): void {
  if (ws.state === "idle" || closed || ops >= MAX_OPS) return
  ops = ops + 1
  sendChunkInternal(false)
}

/**
 * `session_started` arrives; models a normal callback (no reentrant send).
 */
export function serverSessionStarted(): void {
  if (closed || !ws.isOpen() || sessionStarted) return
  clearConnectTimer()
  sessionStarted = true
  flushBufferedChunks()
}

/**
 * `session_started` arrives and `callbacks.onSessionStarted` synchronously
 * dispatches a fresh audio chunk (current code invokes callback before flush).
 */
export function serverSessionStartedWithReentrantSend(): void {
  if (closed || !ws.isOpen() || sessionStarted || ops >= MAX_OPS) return
  ops = ops + 1
  clearConnectTimer()
  sessionStarted = true
  // Flush pre-session buffered chunks before invoking onSessionStarted so a
  // reentrant sendAudioChunk cannot jump ahead of earlier audio or steal previous_text.
  flushBufferedChunks()
  if (!closed) {
    sendChunkInternal(false)
  }
}

export function commitAndCloseStart(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  if (committing) {
    // Reentrant commitAndClose returns the in-flight commit promise.
    return
  }
  if (closed || ws.state === "idle") {
    closeClient()
    return
  }
  committing = true
  if (sessionStarted && ws.isOpen()) {
    dispatchChunk(0, true)
    if (!closed) {
      if (hasCommitResolver || commitTimerId !== 0) {
        commitWaiterLeaked = true
      }
      hasCommitResolver = true
      commitTimerId = timers.schedule("commit", 1)
    } else {
      closeClient()
    }
  } else {
    closeClient()
  }
}

export function serverCommittedTranscript(): void {
  if (closed || !ws.isOpen() || !sessionStarted) return
  if (committing) {
    resolveCommitWaiter(true)
    closeClient()
  }
}

/**
 * `committed_transcript` arrives while committing, and `onCommittedTranscript`
 * synchronously calls `client.close()` (current code calls callback BEFORE
 * `resolveCommitWaiter(true)`).
 */
export function serverCommittedTranscriptReentrantClose(): void {
  if (closed || !ws.isOpen() || !sessionStarted || !committing) return
  // Resolve the commit waiter before invoking onCommittedTranscript so a
  // reentrant close() inside the callback cannot overwrite the true ack.
  if (committing) {
    resolveCommitWaiter(true)
  }
  closeClient()
  if (lastCommitOutcome !== 1) {
    committedTranscriptLostAck = true
  }
}

export function serverCommitNonFatalError(): void {
  if (closed || !ws.isOpen() || !sessionStarted || !committing) return
  resolveCommitWaiter(true)
  closeClient()
}

export function serverFatalError(): void {
  if (closed || !ws.isOpen()) return
  failClient()
}

export function transportDrops(): void {
  if (closed) return
  if (!ws.transportDrop()) return
  clearConnectTimer()
  closed = true
  sessionStarted = false
  bufferedChunks = []
  resolveCommitWaiter(false)
}

export function fireConnectTimeout(): void {
  if (connectTimerId === 0) return
  const fired = timers.fireDue("connect")
  if (fired === 0) return
  connectTimerId = 0
  if (!sessionStarted && !closed) {
    failClient()
  }
}

export function fireCommitTimeout(): void {
  if (commitTimerId === 0) return
  const fired = timers.fireDue("commit")
  if (fired === 0) return
  commitTimerId = 0
  if (hasCommitResolver) {
    resolveCommitWaiter(false)
    closeClient()
  }
}

export function clientCloseNow(): void {
  if (closed || ops >= MAX_OPS) return
  ops = ops + 1
  closeClient()
}

export function tickClock(): void {
  timers.tick()
}

export function invNoLeakedCommitWaiter(): boolean {
  return !commitWaiterLeaked
}

export function invStrictFifoAudioOrder(): boolean {
  return !audioOutOfOrder
}

export function invPreviousTextAtMostOnceOnFirstChunk(): boolean {
  return prevTextSentCount <= 1 && !prevTextOnNonFirst
}

export function invNoAudioAfterFinalCommit(): boolean {
  return !audioSentAfterFinalCommit
}

export function invCommittedTranscriptAcksCommit(): boolean {
  return !committedTranscriptLostAck
}

export function invClosedHasNoTimersOrBuffer(): boolean {
  if (closingExpected && !closed) return false
  if (!closed) return bufferedChunks.length <= MAX_BUFFERED_CHUNKS
  return (
    bufferedChunks.length === 0 &&
    connectTimerId === 0 &&
    commitTimerId === 0 &&
    !hasCommitResolver
  )
}
