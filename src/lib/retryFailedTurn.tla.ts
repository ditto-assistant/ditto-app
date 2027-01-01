/**
 * Formal TLA-ts spec for `src/lib/retryFailedTurn.ts`.
 *
 * Models concurrent retries from the failed-message card and failure notice,
 * `retriedFrom` repeat-failure tracking, `restartCommandMessage`, and late
 * `retryChatQueueMessage` ack reconciliation against WebSocket status updates
 * over `FormalNetwork` and `FormalQueryCache`.
 */

import { FormalNetwork } from "../tla/env/network.ts"
import { FormalQueryCache } from "../tla/env/queryCache.ts"

const cache = new FormalQueryCache(4)
cache.addQuery(false)
const net = new FormalNetwork(4)

// Queue item state in ["chatQueue", graphID, agentID] for turn "msg-1":
// "absent" (completed/canceled) | "failed" | "queued" | "running"
let queueStatus = "failed"
// Timestamp revision of the failed attempt: 1 = first failure, 2 = later failure.
let queueFailedAt = 1
// Value in `retriedFrom.get("msg-1")`: 0 = unset, 1 = T1, 2 = T2.
let retriedFrom = 0
let liveRowStreaming = false

// Two caller slots: slot 1 = failed-message card, slot 2 = failure notice.
let retry1ReqId = 0
let retry1FailedAt = 0
let retry1PrevRetriedFrom = 0
let retry2ReqId = 0
let retry2FailedAt = 0
let retry2PrevRetriedFrom = 0

let duplicateConcurrentRpc = false
let wipedStreamingRow = false
let regressedQueueState = false
let clobberedRepeatFlag = false

function isTurnStillFailed(): boolean {
  return queueStatus === "failed"
}

function failedAgainAfterRetry(failedAt: number): boolean {
  return retriedFrom !== 0 && failedAt !== 0 && retriedFrom !== failedAt
}

function startRetry(slot: number): void {
  if (!isTurnStillFailed()) return
  // In-flight deduplication: share the existing retry promise for this turn.
  if (retry1ReqId !== 0 || retry2ReqId !== 0) return
  const currentFailedAt = queueFailedAt
  const prevRetriedFrom = retriedFrom
  if (liveRowStreaming) {
    wipedStreamingRow = true
    liveRowStreaming = false
  }
  if (currentFailedAt !== 0) {
    retriedFrom = currentFailedAt
  }
  const reqId = net.send("retry", slot, "msg-1")
  if (reqId === 0) {
    retriedFrom = prevRetriedFrom
    return
  }
  if (slot === 1) {
    retry1ReqId = reqId
    retry1FailedAt = currentFailedAt
    retry1PrevRetriedFrom = prevRetriedFrom
  } else {
    retry2ReqId = reqId
    retry2FailedAt = currentFailedAt
    retry2PrevRetriedFrom = prevRetriedFrom
  }
}

export function clickRetryFromCard(): void {
  if (retry1ReqId !== 0) return
  startRetry(1)
}

export function clickRetryFromNotice(): void {
  if (retry2ReqId !== 0) return
  startRetry(2)
}

export function serverWsQueued(): void {
  if (retry1ReqId === 0 && retry2ReqId === 0) return
  if (queueStatus !== "failed") return
  queueStatus = "queued"
}

export function serverWsRunning(): void {
  if (queueStatus !== "queued") return
  queueStatus = "running"
  liveRowStreaming = true
}

export function serverWsCompleted(): void {
  if (queueStatus !== "running") return
  queueStatus = "absent"
  liveRowStreaming = false
}

export function serverWsFailedAgain(): void {
  if (queueStatus !== "queued" && queueStatus !== "running") return
  if (queueFailedAt >= 2) return
  queueStatus = "failed"
  queueFailedAt = 2
  liveRowStreaming = false
}

function applyRetryAckIfStillFailed(sourceFailedAt: number): void {
  // Only apply the ack's `queued` frame if the cached row is still the exact
  // failed attempt we retried; never regress `running`, resurrect `completed`,
  // or overwrite a newer `failed` attempt.
  if (queueStatus !== "failed" || queueFailedAt !== sourceFailedAt) return
  queueStatus = "queued"
}

export function retryAckResolvesSlot1(): void {
  if (retry1ReqId === 0) return
  if (!net.settle(retry1ReqId)) return
  const sourceFailedAt = retry1FailedAt
  retry1ReqId = 0
  retry1FailedAt = 0
  applyRetryAckIfStillFailed(sourceFailedAt)
}

export function retryAckResolvesSlot2(): void {
  if (retry2ReqId === 0) return
  if (!net.settle(retry2ReqId)) return
  const sourceFailedAt = retry2FailedAt
  retry2ReqId = 0
  retry2FailedAt = 0
  applyRetryAckIfStillFailed(sourceFailedAt)
}

function rollbackRetriedFromIfStillSameFailure(
  sourceFailedAt: number,
  prevRetriedFrom: number
): void {
  // Only roll back retriedFrom when the cached turn is still the exact same
  // failed attempt; if WS already moved it to queued/running/completed or a
  // newer failedAt, the retry did reach the server and must stay recorded.
  if (
    queueStatus === "failed" &&
    queueFailedAt === sourceFailedAt &&
    retriedFrom === sourceFailedAt
  ) {
    retriedFrom = prevRetriedFrom
  }
}

export function retryAckRejectsSlot1(): void {
  if (retry1ReqId === 0) return
  if (!net.settle(retry1ReqId)) return
  const sourceFailedAt = retry1FailedAt
  const prevRetriedFrom = retry1PrevRetriedFrom
  retry1ReqId = 0
  retry1FailedAt = 0
  retry1PrevRetriedFrom = 0
  rollbackRetriedFromIfStillSameFailure(sourceFailedAt, prevRetriedFrom)
  if (
    queueStatus === "failed" &&
    queueFailedAt === 2 &&
    sourceFailedAt === 2 &&
    !failedAgainAfterRetry(2)
  ) {
    clobberedRepeatFlag = true
  }
}

export function retryAckRejectsSlot2(): void {
  if (retry2ReqId === 0) return
  if (!net.settle(retry2ReqId)) return
  const sourceFailedAt = retry2FailedAt
  const prevRetriedFrom = retry2PrevRetriedFrom
  retry2ReqId = 0
  retry2FailedAt = 0
  retry2PrevRetriedFrom = 0
  rollbackRetriedFromIfStillSameFailure(sourceFailedAt, prevRetriedFrom)
  if (
    queueStatus === "failed" &&
    queueFailedAt === 2 &&
    sourceFailedAt === 2 &&
    !failedAgainAfterRetry(2)
  ) {
    clobberedRepeatFlag = true
  }
}

export function invNoDuplicateConcurrentRetry(): boolean {
  return !duplicateConcurrentRpc
}

export function invNoWipingStreamingRow(): boolean {
  return !wipedStreamingRow
}

export function invNoStaleQueuedRegression(): boolean {
  return !regressedQueueState
}

export function invFailedRetryRpcPreservesRepeatFlag(): boolean {
  return !clobberedRepeatFlag
}
