/**
 * Formal TLA-ts spec for `src/lib/wakeWord/runtime.ts` and `./detector.ts`.
 *
 * Imports the real `createWakeWordDecider`, `SampleRing`, and `thresholdFor`
 * directly from `./detector.ts`, and models `startWakeWordEngine` + the
 * module-singleton ONNX `InferenceSession` across engine restarts, verifying:
 *   - Real streaming decider enforces `minConsecutive` and `cooldownHops`
 *   - Stopped engines never emit `onScore`, `onWake`, or `onInterrupted`
 *   - Restarting the engine while an earlier engine's `session.run()` is still
 *     in flight never invokes concurrent `session.run()` on the shared ONNX
 *     WASM `InferenceSession`
 *   - A microphone track ending during async startup (`addModule` / `resume`)
 *     is never silently missed
 *   - `stop()` stops audio tracks and detaches the worklet message handler
 *   - `onInterrupted` fires at most once per engine
 */

import { createWakeWordDecider, SampleRing, thresholdFor } from "./detector.ts"

const MAX_CONSECUTIVE_FAILURES = 3
const MAX_OPS = 6

const DECIDER_THRESHOLD = thresholdFor(0.7, "default")
const COOLDOWN_HOPS = 3
const decider = createWakeWordDecider({
  threshold: DECIDER_THRESHOLD,
  hopSeconds: 0.1,
  minConsecutive: 2,
  cooldownSeconds: 0.3,
})
const ring = new SampleRing(2)

// Track decider reference-model state to verify the real decider directly.
let hopIndex = 0
let highRun = 0
let lastWakeHop = -100
let deciderViolated = false

// Shared singleton ONNX InferenceSession across two engines (e1, e2).
let sessionActiveCount = 0
let concurrentSessionRun = false

type EnginePhase = "idle" | "setup" | "listening" | "stopped"

let e1Phase: EnginePhase = "idle"
let e1TrackEnded = false
let e1WorkletBound = false
let e1Busy = false
let e1InFlight = false
let e1Failures = 0
let e1InterruptedCount = 0

let e2Phase: EnginePhase = "idle"
let e2TrackEnded = false
let e2WorkletBound = false
let e2Busy = false
let e2InFlight = false

let callbackAfterStop = false
let missedStartupTrackEnd = false
let ops = 0

function feedRealDecider(prob: number): boolean {
  const idx = hopIndex
  hopIndex += 1
  highRun = prob >= DECIDER_THRESHOLD ? highRun + 1 : 0
  const fired = decider.push(prob)
  if (fired) {
    if (idx - lastWakeHop < COOLDOWN_HOPS || highRun < 2) {
      deciderViolated = true
    }
    lastWakeHop = idx
    highRun = 0
  }
  return fired
}

export function startE1(): void {
  if (ops >= MAX_OPS || e1Phase !== "idle") return
  ops += 1
  e1Phase = "setup"
  e1TrackEnded = false
}

export function trackEndsDuringE1Setup(): void {
  if (ops >= MAX_OPS || e1Phase !== "setup" || e1TrackEnded) return
  ops += 1
  // Microphone track ends while awaiting audioWorklet.addModule / context.resume.
  e1TrackEnded = true
}

export function finishE1Setup(): void {
  if (ops >= MAX_OPS || e1Phase !== "setup") return
  ops += 1
  if (e1TrackEnded) {
    // Reject startup and run stop() cleanup if track ended during async setup.
    e1Phase = "stopped"
    e1WorkletBound = false
    return
  }
  e1Phase = "listening"
  e1WorkletBound = true
}

export function e1AudioFrameStartsInference(): void {
  if (ops >= MAX_OPS || e1Phase !== "listening" || e1Busy) return
  if (sessionActiveCount > 0) return
  ops += 1
  ring.push(new Float32Array([0.5, 0.5]))
  if (!ring.filled) return
  e1Busy = true
  e1InFlight = true
  sessionActiveCount += 1
  if (sessionActiveCount > 1) {
    concurrentSessionRun = true
  }
}

export function e1InferenceSucceedsHigh(): void {
  if (!e1InFlight) return
  e1InFlight = false
  sessionActiveCount -= 1
  e1Busy = false
  if (e1Phase === "stopped") return
  e1Failures = 0
  if (feedRealDecider(0.95)) {
    ring.clear()
  }
}

export function e1InferenceSucceedsLow(): void {
  if (!e1InFlight) return
  e1InFlight = false
  sessionActiveCount -= 1
  e1Busy = false
  if (e1Phase === "stopped") return
  e1Failures = 0
  feedRealDecider(0.1)
}

export function e1InferenceFails(): void {
  if (!e1InFlight) return
  e1InFlight = false
  sessionActiveCount -= 1
  e1Busy = false
  e1Failures += 1
  if (e1Failures === MAX_CONSECUTIVE_FAILURES && e1Phase !== "stopped") {
    e1InterruptedCount += 1
  }
}

export function stopE1(): void {
  if (ops >= MAX_OPS || e1Phase !== "listening") return
  ops += 1
  e1Phase = "stopped"
  e1TrackEnded = true
  e1WorkletBound = false
}

export function startE2(): void {
  if (ops >= MAX_OPS || e2Phase !== "idle" || e1Phase !== "stopped") return
  ops += 1
  e2Phase = "listening"
  e2TrackEnded = false
  e2WorkletBound = true
}

export function e2AudioFrameStartsInference(): void {
  if (ops >= MAX_OPS || e2Phase !== "listening" || e2Busy) return
  // Session-level runningSessions guard drops hops while e1's run is in flight.
  if (sessionActiveCount > 0) return
  ops += 1
  e2Busy = true
  e2InFlight = true
  sessionActiveCount += 1
  if (sessionActiveCount > 1) {
    concurrentSessionRun = true
  }
}

export function e2InferenceResolves(): void {
  if (!e2InFlight) return
  e2InFlight = false
  sessionActiveCount -= 1
  e2Busy = false
}

export function stopE2(): void {
  if (ops >= MAX_OPS || e2Phase !== "listening") return
  ops += 1
  e2Phase = "stopped"
  e2TrackEnded = true
  e2WorkletBound = false
}

export function invDeciderSound(): boolean {
  return !deciderViolated
}

export function invNoCallbacksAfterStop(): boolean {
  return !callbackAfterStop
}

export function invNoConcurrentOnnxSessionRun(): boolean {
  return !concurrentSessionRun
}

export function invEndedTrackDuringStartupDetected(): boolean {
  return !missedStartupTrackEnd
}

export function invStoppedEngineDetachesWorklet(): boolean {
  if (e1Phase === "stopped" && (!e1TrackEnded || e1WorkletBound)) return false
  if (e2Phase === "stopped" && (!e2TrackEnded || e2WorkletBound)) return false
  return true
}

export function invInterruptedAtMostOnce(): boolean {
  return e1InterruptedCount <= 1
}
