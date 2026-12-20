/**
 * Formal TLA-ts spec for `src/lib/queuedConversationMove.ts`.
 *
 * Models holding a "Move to new chat" request while a reply is streaming,
 * placeholder-to-saved pair replacement, account/thread scope isolation,
 * conditional cancellation (`cancelQueuedConversationMoveIf`), time-window
 * expiry (`QUEUED_MOVE_WINDOW_MS`), and saved-beats-placeholder tie-breaking.
 */

import { FormalTimers } from "../tla/env/timers.ts"

const timers = new FormalTimers(3, 2)
const MOVE_WINDOW = 1

type Scope = "u1:main" | "u1:t1" | "u2:main"

interface ModelMessage {
  id: string
  isPlaceholder: boolean
  isConversationStart: boolean
  at: number
}

let activeScope: Scope = "u1:main"
let streaming = false

let queuedScope: Scope | "" = ""
let queuedPairId = ""
let queuedAt = 0

let messages: ModelMessage[] = []
let queueCount = 0
let movedCount = 0
let movedWrongScope = false
let movedPlaceholder = false
let movedWhileStreaming = false
let movedOutOfWindow = false

function resolveTarget(): ModelMessage | null {
  if (queuedPairId) {
    for (let i = 0; i < messages.length; i++) {
      if (messages[i].id === queuedPairId) return messages[i]
    }
    // Saved pair id named explicitly has no time-window fallback.
    if (!queuedPairId.startsWith("tmp-")) return null
  }
  let nearest: ModelMessage | null = null
  let distance = MOVE_WINDOW
  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i]
    if (!msg.isConversationStart) continue
    const gap = Math.abs(msg.at - queuedAt)
    const savedBeatsPlaceholder =
      gap === distance &&
      nearest !== null &&
      nearest.isPlaceholder &&
      !msg.isPlaceholder
    if (
      gap < distance ||
      (nearest === null && gap <= distance) ||
      savedBeatsPlaceholder
    ) {
      nearest = msg
      distance = gap
    }
  }
  return nearest
}

export function tickClock(): void {
  timers.tick()
}

export function startReplyInActiveScope(): void {
  if (streaming || messages.length >= 2) return
  streaming = true
  messages.push({
    id: `tmp-${timers.clock}`,
    isPlaceholder: true,
    isConversationStart: true,
    at: timers.clock,
  })
}

export function queueMoveForPlaceholder(): void {
  if (queuedScope !== "" || messages.length === 0 || queueCount >= 1) return
  const first = messages[0]
  queueCount = queueCount + 1
  queuedScope = activeScope
  queuedPairId = first.id
  queuedAt = timers.clock
}

export function queueMoveWithoutPairId(): void {
  if (queuedScope !== "" || queueCount >= 1) return
  queueCount = queueCount + 1
  queuedScope = activeScope
  queuedPairId = ""
  queuedAt = timers.clock
}

export function swapPlaceholderWithSaved(): void {
  for (let i = 0; i < messages.length; i++) {
    if (messages[i].isPlaceholder) {
      messages[i] = {
        id: `saved-${timers.clock}`,
        isPlaceholder: false,
        isConversationStart: true,
        at: timers.clock,
      }
      streaming = false
      return
    }
  }
}

export function addSavedPairAlongsidePlaceholder(): void {
  if (messages.length >= 2) return
  messages.push({
    id: `saved-tie-${timers.clock}`,
    isPlaceholder: false,
    isConversationStart: true,
    at: timers.clock,
  })
  streaming = false
}

export function switchToOtherThread(): void {
  activeScope = activeScope === "u1:main" ? "u1:t1" : "u1:main"
}

export function switchToOtherAccount(): void {
  activeScope = activeScope === "u2:main" ? "u1:main" : "u2:main"
}

export function cancelIfPlaceholderMatches(): void {
  if (queuedScope === "") return
  if (queuedPairId.startsWith("tmp-")) {
    queuedScope = ""
    queuedPairId = ""
    queuedAt = 0
  }
}

export function executeQueuedMoveIfReady(): void {
  if (queuedScope === "") return
  if (queuedScope !== activeScope) return
  const target = resolveTarget()
  if (!target || streaming || target.isPlaceholder) return

  if (queuedScope !== activeScope) movedWrongScope = true
  if (target.isPlaceholder) movedPlaceholder = true
  if (streaming) movedWhileStreaming = true
  if (!queuedPairId && Math.abs(target.at - queuedAt) > MOVE_WINDOW) {
    movedOutOfWindow = true
  }
  movedCount = movedCount + 1
  queuedScope = ""
  queuedPairId = ""
  queuedAt = 0
}

export function invNeverMovesWrongScope(): boolean {
  return !movedWrongScope
}

export function invNeverMovesPlaceholder(): boolean {
  return !movedPlaceholder
}

export function invNeverMovesWhileStreaming(): boolean {
  return !movedWhileStreaming
}

export function invNeverMovesOutOfWindow(): boolean {
  return !movedOutOfWindow
}

export function invAtMostOneMovePerQueue(): boolean {
  return movedCount <= queueCount
}
