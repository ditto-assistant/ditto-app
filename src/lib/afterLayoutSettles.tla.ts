/**
 * Formal TLA-ts spec for `src/lib/afterLayoutSettles.ts`.
 *
 * Models the race between double-`requestAnimationFrame` settlement and
 * `document` `visibilitychange` -> `"hidden"` over `FormalDomSurface`:
 * - Callback executes at most once regardless of interleaving between rAF
 *   ticks and visibility transitions.
 * - If the document is already hidden on registration, callback runs
 *   synchronously without leaving a `visibilitychange` listener attached.
 * - Once settled, the `visibilitychange` listener is detached.
 * - Animation frames do not fire while the document is hidden.
 */

import { FormalDomSurface } from "../tla/env/dom.ts"

const dom = new FormalDomSurface()
const MAX_OPS = 6

let registered = false
let done = false
let listenerAttached = false
let rafStage = 0 // 0 = none, 1 = waiting for first rAF, 2 = waiting for second rAF
let callbackCount = 0
let ops = 0

function runCallback(): void {
  if (done) return
  done = true
  listenerAttached = false
  callbackCount = callbackCount + 1
}

export function registerAfterLayoutSettles(): void {
  if (registered || ops >= MAX_OPS) return
  ops = ops + 1
  registered = true
  if (dom.visibilityState === "hidden") {
    runCallback()
    return
  }
  listenerAttached = true
  rafStage = 1
}

export function hideDocument(): void {
  if (ops >= MAX_OPS || dom.visibilityState === "hidden") return
  ops = ops + 1
  dom.setVisibility("hidden")
  if (listenerAttached) {
    runCallback()
  }
}

export function showDocument(): void {
  if (ops >= MAX_OPS || dom.visibilityState === "visible") return
  ops = ops + 1
  dom.setVisibility("visible")
}

export function tickAnimationFrame(): void {
  if (ops >= MAX_OPS) return
  if (dom.visibilityState === "hidden") return
  if (rafStage === 0) return
  ops = ops + 1
  if (rafStage === 1) {
    rafStage = 2
  } else if (rafStage === 2) {
    rafStage = 0
    runCallback()
  }
}

export function invCallbackRunsAtMostOnce(): boolean {
  return callbackCount <= 1
}

export function invListenerDetachedWhenDone(): boolean {
  return !done || !listenerAttached
}

export function invHiddenRegistrationRunsImmediatelyWithoutListener(): boolean {
  if (!registered || dom.visibilityState !== "hidden") return true
  return done && !listenerAttached
}

export function invCallbackOnlyRunsAfterRegistration(): boolean {
  return registered || callbackCount === 0
}
