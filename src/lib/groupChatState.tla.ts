/**
 * Formal TLA-ts spec for `src/lib/groupChatState.ts`.
 *
 * Models realtime WebSocket event handling (`group.message`,
 * `group.stream.start`, `group.stream.delta`, `group.stream.done`), expiry
 * timers (`FormalTimers`), optimistic/durable message cache deduplication and
 * ordering, and sidebar preview updates.
 */

import { FormalTimers } from "../tla/env/timers.ts"

const timers = new FormalTimers(3, 5)
const STALE_TTL = 2

interface CachedMsg {
  id: string
  clientId: string
  createdAt: number
}

// Message list cache for thread "gc-1"
let messages: CachedMsg[] = []
let sentOpt = false
// Group chat list preview for thread "gc-1"
let previewUpdatedAt = 0
let previewMsgId = ""

// Active streams for thread "gc-1" (s1 from agent A, s2 from agent A)
let s1Active = false
let s1Done = false
let s1Text = ""
let s2Active = false

let steps = 0
const MAX_STEPS = 4

function sortMessages(items: CachedMsg[]): CachedMsg[] {
  const copy = items.slice()
  copy.sort((a, b) => {
    const diff = a.createdAt - b.createdAt
    if (diff !== 0) return diff
    if (a.id < b.id) return -1
    if (a.id > b.id) return 1
    return 0
  })
  return copy
}

function appendMessageToCache(msg: CachedMsg): void {
  const kept: CachedMsg[] = []
  for (let i = 0; i < messages.length; i += 1) {
    const item = messages[i]
    const dupId = item.id === msg.id
    const dupClient = msg.clientId !== "" && item.clientId === msg.clientId
    if (!dupId && !dupClient) {
      kept.push(item)
    }
  }
  messages = sortMessages([...kept, msg])
}

function updatePreview(msg: CachedMsg): void {
  if (previewMsgId !== "" && msg.createdAt < previewUpdatedAt) return
  previewUpdatedAt = msg.createdAt
  previewMsgId = msg.id
}

export function optimisticUserSend(): void {
  if (steps >= MAX_STEPS || sentOpt) return
  steps += 1
  sentOpt = true
  // Client clock slightly ahead (createdAt = 3) before server assigns createdAt = 1.
  messages = sortMessages([
    ...messages,
    { id: "opt-1", clientId: "c1", createdAt: 3 },
  ])
}

export function wsMessageOtherAt2(): void {
  if (steps >= MAX_STEPS) return
  for (let i = 0; i < messages.length; i += 1) {
    if (messages[i].id === "srv-2") return
  }
  steps += 1
  const msg: CachedMsg = { id: "srv-2", clientId: "", createdAt: 2 }
  appendMessageToCache(msg)
  updatePreview(msg)
}

export function serverHydratesRealUserMsgWithoutClientId(): void {
  if (steps >= MAX_STEPS) return
  for (let i = 0; i < messages.length; i += 1) {
    if (messages[i].id === "srv-1") return
  }
  steps += 1
  messages = sortMessages([
    ...messages,
    { id: "srv-1", clientId: "", createdAt: 1 },
  ])
}

export function wsMessageConfirmUserAt1(): void {
  if (steps >= MAX_STEPS || !sentOpt) return
  steps += 1
  const msg: CachedMsg = { id: "srv-1", clientId: "c1", createdAt: 1 }
  appendMessageToCache(msg)
  updatePreview(msg)
}

export function wsStream1Start(): void {
  if (steps >= MAX_STEPS) return
  if (s1Done) return
  steps += 1
  timers.cancelTag("s1")
  timers.schedule("s1", STALE_TTL)
  s1Active = true
  s1Text = ""
}

export function wsStream1Delta(): void {
  if (steps >= MAX_STEPS) return
  if (s1Done) return
  steps += 1
  timers.cancelTag("s1")
  timers.schedule("s1", STALE_TTL)
  s1Active = true
  s1Text = s1Text === "" ? "hi" : "hi!"
}

export function wsStream1Done(): void {
  if (steps >= MAX_STEPS || !s1Active) return
  steps += 1
  timers.cancelTag("s1")
  s1Active = false
  s1Done = true
}

export function wsStream2Start(): void {
  if (steps >= MAX_STEPS) return
  steps += 1
  timers.cancelTag("s2")
  timers.schedule("s2", STALE_TTL)
  s2Active = true
}

export function wsAgentMessageWithStream1(): void {
  if (steps >= MAX_STEPS) return
  steps += 1
  const msg: CachedMsg = { id: "ag-1", clientId: "", createdAt: 4 }
  appendMessageToCache(msg)
  if (s1Active) {
    timers.cancelTag("s1")
    s1Active = false
  }
  s1Done = true
  updatePreview(msg)
}

export function tickClock(): void {
  timers.tick()
}

export function expireStream1(): void {
  const fired = timers.fireDue("s1")
  if (fired === 0) return
  s1Active = false
}

export function clearAllStreams(): void {
  if (steps >= MAX_STEPS || (!s1Active && !s2Active)) return
  steps += 1
  timers.cancelTag("s1")
  timers.cancelTag("s2")
  s1Active = false
  s2Active = false
}

export function invNoDuplicateMessageIdsOrClientIds(): boolean {
  for (let i = 0; i < messages.length; i += 1) {
    for (let j = i + 1; j < messages.length; j += 1) {
      if (messages[i].id === messages[j].id) return false
      if (
        messages[i].clientId !== "" &&
        messages[i].clientId === messages[j].clientId
      ) {
        return false
      }
    }
  }
  return true
}

export function invMessagesSortedOldestFirst(): boolean {
  for (let i = 1; i < messages.length; i += 1) {
    if (messages[i - 1].createdAt > messages[i].createdAt) return false
  }
  return true
}

export function invPreviewNeverRegressesToOlderMessage(): boolean {
  if (previewMsgId === "") return true
  let maxCreatedAt = 0
  for (let i = 0; i < messages.length; i += 1) {
    // Only check messages delivered via WS (not unsent optimistic rows)
    if (messages[i].id !== "opt-1" && messages[i].createdAt > maxCreatedAt) {
      maxCreatedAt = messages[i].createdAt
    }
  }
  return previewUpdatedAt >= maxCreatedAt
}

export function invTimersMatchActiveStreams(): boolean {
  const t1 = timers.hasActive("s1")
  const t2 = timers.hasActive("s2")
  return t1 === s1Active && t2 === s2Active
}

export function invFinishedStreamNotResurrectedByLateDelta(): boolean {
  return !(s1Done && s1Active)
}
