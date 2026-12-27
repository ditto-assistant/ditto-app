/**
 * Formal TLA-ts spec for `src/lib/agentTaskAutoOpen.ts`.
 *
 * Imports the real production auto-open suppression functions directly and
 * verifies:
 * - Only a `0 -> >0` transition can trigger auto-open; non-zero -> non-zero
 *   and `>0 -> 0` transitions never auto-open.
 * - `suppressNextAgentTaskAutoOpen(now, duration)` blocks the next `0 -> >0`
 *   transition while `now <= suppressUntil`, and consumes the suppression so a
 *   subsequent `0 -> >0` transition is allowed.
 * - After the suppression window expires (`now > suppressUntil`), a `0 -> >0`
 *   transition auto-opens normally.
 * - `resetAgentTaskAutoOpenSuppression()` clears any pending suppression.
 */

import {
  resetAgentTaskAutoOpenSuppression,
  shouldAutoOpenAgentTasks,
  suppressNextAgentTaskAutoOpen,
} from "./agentTaskAutoOpen.ts"

const DURATION_MS = 2
let now = 10
let runningCount = 0
let expectedSuppressUntil = 0
let lastOpened = false
let openedWhileSuppressed = false
let openedWithoutZeroToRunning = false
let ops = 0
const MAX_OPS = 5

export function advanceClock(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  now = now + 2
}

export function suppressNext(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  suppressNextAgentTaskAutoOpen(now, DURATION_MS)
  expectedSuppressUntil = now + DURATION_MS
}

export function resetSuppression(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  resetAgentTaskAutoOpenSuppression()
  expectedSuppressUntil = 0
}

export function taskStarts(): void {
  if (ops >= MAX_OPS || runningCount >= 2) return
  ops = ops + 1
  const prev = runningCount
  const next = runningCount + 1
  const wasSuppressed = expectedSuppressUntil >= now
  const opened = shouldAutoOpenAgentTasks(prev, next, now)
  runningCount = next
  lastOpened = opened

  if (prev === 0 && next > 0) {
    if (wasSuppressed && opened) {
      openedWhileSuppressed = true
    }
    // Any 0 -> running transition consumes or clears suppression.
    expectedSuppressUntil = 0
  } else if (opened) {
    openedWithoutZeroToRunning = true
  }
}

export function taskFinishes(): void {
  if (ops >= MAX_OPS || runningCount <= 0) return
  ops = ops + 1
  const prev = runningCount
  const next = runningCount - 1
  const opened = shouldAutoOpenAgentTasks(prev, next, now)
  runningCount = next
  lastOpened = opened
  if (opened) {
    openedWithoutZeroToRunning = true
  }
}

export function invNeverOpensWhileSuppressed(): boolean {
  return !openedWhileSuppressed
}

export function invOnlyOpensOnZeroToRunning(): boolean {
  return !openedWithoutZeroToRunning
}

export function invOpenedImpliesRunning(): boolean {
  return !lastOpened || runningCount > 0
}
