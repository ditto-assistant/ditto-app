/**
 * Formal TLA-ts spec for `src/hooks/liveModeVadGate.ts`.
 *
 * Imports the real `LiveModeVadGate` class directly and explores arbitrary
 * interleavings of audio frames, immediate and barge-in-confirmed speech
 * starts, preliminary `markSpeechStarted` notifications, `endSpeech`,
 * `discardBufferedFrames`, `commitPendingSpeech`, and `reset` to verify:
 *   - Emitted events strictly follow `activity_start -> audio* -> activity_end`
 *   - `isSpeechActive()` always agrees with the emitted protocol state
 *   - `isSpeechActive()` and `isBargeInPending()` are mutually exclusive
 *   - Unconfirmed barge-in interruptions discarded by `commitPendingSpeech()`
 *     never leave stale `speechStarted` state that later commits ambient audio
 *   - Buffered pre-roll/pending audio emissions never exceed `maxPendingFrames`
 */

import {
  LiveModeVadGate,
  type LiveModeVadGateEvent,
} from "./liveModeVadGate.ts"

const MAX_BUFFERED_FRAMES = 2
const MAX_PENDING_FRAMES = 3
const BARGE_IN = {
  confirmSpeechFrames: 2,
  confirmWindowFrames: 3,
  speechThreshold: 0.6,
  maxPendingFrames: MAX_PENDING_FRAMES,
}

const FRAME_LOW = new Float32Array([0.1])
const FRAME_HIGH = new Float32Array([0.9])

const gate = new LiveModeVadGate(MAX_BUFFERED_FRAMES, BARGE_IN)

let protocolActive = false
let protocolViolation = false
let spuriousCommit = false
let idleSpeechMarked = false
let maxBatchAudio = 0
let steps = 0

const MAX_STEPS = 5

function observeEvents(events: LiveModeVadGateEvent[]): void {
  let audioCount = 0
  for (let i = 0; i < events.length; i += 1) {
    const ev = events[i]!
    if (ev.type === "activity_start") {
      if (protocolActive) {
        protocolViolation = true
      }
      protocolActive = true
    } else if (ev.type === "audio") {
      if (!protocolActive) {
        protocolViolation = true
      }
      audioCount += 1
    } else if (ev.type === "activity_end") {
      if (!protocolActive) {
        protocolViolation = true
      }
      protocolActive = false
    }
  }
  if (audioCount > maxBatchAudio) {
    maxBatchAudio = audioCount
  }
}

export function frameQuietPlayback(): void {
  if (steps >= MAX_STEPS) return
  steps += 1
  const wasPending = gate.isBargeInPending()
  const events = gate.handleFrame(FRAME_LOW, {
    speechProbability: 0.1,
    playbackActive: true,
  })
  observeEvents(events)
  if (wasPending && gate.isSpeechActive()) {
    idleSpeechMarked = false
  }
}

export function frameSpeechPlayback(): void {
  if (steps >= MAX_STEPS) return
  steps += 1
  const events = gate.handleFrame(FRAME_HIGH, {
    speechProbability: 0.9,
    playbackActive: true,
  })
  observeEvents(events)
  if (gate.isSpeechActive()) {
    idleSpeechMarked = false
  }
}

export function frameNoPlayback(): void {
  if (steps >= MAX_STEPS) return
  steps += 1
  const events = gate.handleFrame(FRAME_LOW, {
    speechProbability: 0.1,
    playbackActive: false,
  })
  observeEvents(events)
  if (gate.isSpeechActive()) {
    idleSpeechMarked = false
  }
}

export function startImmediate(): void {
  if (steps >= MAX_STEPS) return
  steps += 1
  const events = gate.startSpeech(false)
  observeEvents(events)
  if (gate.isSpeechActive()) {
    idleSpeechMarked = false
  }
}

export function startWithBargeIn(): void {
  if (steps >= MAX_STEPS) return
  steps += 1
  const events = gate.startSpeech(true)
  observeEvents(events)
  if (gate.isBargeInPending()) {
    idleSpeechMarked = false
  }
}

export function markStarted(): void {
  if (steps >= MAX_STEPS) return
  steps += 1
  const eligibleForPendingCommit =
    !gate.isSpeechActive() && !gate.isBargeInPending()
  gate.markSpeechStarted()
  if (eligibleForPendingCommit) {
    idleSpeechMarked = true
  }
}

export function endSpeech(): void {
  if (steps >= MAX_STEPS) return
  steps += 1
  idleSpeechMarked = false
  observeEvents(gate.endSpeech())
}

export function discardBuffered(): void {
  if (steps >= MAX_STEPS) return
  steps += 1
  idleSpeechMarked = false
  gate.discardBufferedFrames()
}

export function commitPending(): void {
  if (steps >= MAX_STEPS) return
  steps += 1
  const wasActive = gate.isSpeechActive()
  const wasBargeInPending = gate.isBargeInPending()
  const allowedToCommit = wasActive || (!wasBargeInPending && idleSpeechMarked)
  const events = gate.commitPendingSpeech()
  observeEvents(events)
  if (!allowedToCommit && events.length > 0) {
    spuriousCommit = true
  }
  idleSpeechMarked = false
}

export function resetGate(): void {
  if (steps >= MAX_STEPS) return
  steps += 1
  idleSpeechMarked = false
  observeEvents(gate.reset())
}

export function invProtocolBalanced(): boolean {
  return !protocolViolation
}

export function invActiveMatchesProtocol(): boolean {
  return gate.isSpeechActive() === protocolActive
}

export function invNeverActiveAndBargeInPending(): boolean {
  return !(gate.isSpeechActive() && gate.isBargeInPending())
}

export function invNoSpuriousCommitAfterDiscardedBargeIn(): boolean {
  return !spuriousCommit
}

export function invBufferedEmissionBounded(): boolean {
  return maxBatchAudio <= MAX_PENDING_FRAMES
}
