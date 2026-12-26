/**
 * Formal TLA-ts spec for `src/lib/artifactImagePreviewRecovery.ts`.
 *
 * Models `recoverChatArtifactImage` and `fetchRecoveredArtifactImage` over
 * `FormalNetwork`:
 * - Stage 1 (`readAgentArtifact`): if it resolves with a safe fresh URL
 *   distinct from `failedURL` and the signal is not aborted, returns
 *   `{ revoke: false }` without hitting the authenticated content endpoint.
 * - If Stage 1 returns the same `failedURL`, an unsafe/empty URL, or rejects
 *   while not aborted, falls back to Stage 2 (`fetchAgentArtifactContent`).
 * - If the signal aborts at any point (before Stage 1, during Stage 1, during
 *   Stage 2 fetch, or during `response.blob()`), recovery rejects with
 *   AbortError and never allocates/leaks an object URL.
 * - Stage 2 rejects empty blobs and non-image MIME types (while allowing
 *   `image/*`, `application/octet-stream`, and empty MIME types), returning
 *   `{ revoke: true }` only for valid displayable image blobs.
 */

import { FormalNetwork } from "../tla/env/network.ts"

const net = new FormalNetwork(4)

type Phase =
  | "idle"
  | "reading_artifact"
  | "fetching_content"
  | "resolved_fresh_url"
  | "resolved_object_url"
  | "rejected_abort"
  | "rejected_error"

let phase: Phase = "idle"
let aborted = false
let activeReqId = 0
let contentFetchStarted = false
let objectUrlCreated = false
let validImageBlob = false
let ops = 0
const MAX_OPS = 5

export function startRecovery(): void {
  if (ops >= MAX_OPS || phase !== "idle") return
  ops = ops + 1
  if (aborted) {
    phase = "rejected_abort"
    return
  }
  activeReqId = net.send("read_artifact", 1, "artifact")
  phase = "reading_artifact"
}

export function abortSignal(): void {
  if (ops >= MAX_OPS || aborted) return
  ops = ops + 1
  aborted = true
  if (activeReqId > 0) {
    net.abort(activeReqId)
    activeReqId = 0
  }
  if (phase === "reading_artifact" || phase === "fetching_content") {
    phase = "rejected_abort"
  }
}

export function readReturnsDistinctFreshUrl(): void {
  if (ops >= MAX_OPS || phase !== "reading_artifact" || activeReqId === 0)
    return
  ops = ops + 1
  const req = net.settle(activeReqId)
  if (!req) return
  activeReqId = 0
  if (aborted) {
    phase = "rejected_abort"
    return
  }
  phase = "resolved_fresh_url"
}

export function readReturnsSameFailedUrl(): void {
  if (ops >= MAX_OPS || phase !== "reading_artifact" || activeReqId === 0)
    return
  ops = ops + 1
  const req = net.settle(activeReqId)
  if (!req) return
  activeReqId = 0
  if (aborted) {
    phase = "rejected_abort"
    return
  }
  contentFetchStarted = true
  activeReqId = net.send("fetch_content", 2, "content")
  phase = "fetching_content"
}

export function readFails(): void {
  if (ops >= MAX_OPS || phase !== "reading_artifact" || activeReqId === 0)
    return
  ops = ops + 1
  const req = net.settle(activeReqId)
  if (!req) return
  activeReqId = 0
  if (aborted) {
    phase = "rejected_abort"
    return
  }
  contentFetchStarted = true
  activeReqId = net.send("fetch_content", 2, "content")
  phase = "fetching_content"
}

export function contentReturnsValidImage(): void {
  if (ops >= MAX_OPS || phase !== "fetching_content" || activeReqId === 0)
    return
  ops = ops + 1
  const req = net.settle(activeReqId)
  if (!req) return
  activeReqId = 0
  if (aborted) {
    phase = "rejected_abort"
    return
  }
  validImageBlob = true
  objectUrlCreated = true
  phase = "resolved_object_url"
}

export function contentReturnsNonImageOrEmpty(): void {
  if (ops >= MAX_OPS || phase !== "fetching_content" || activeReqId === 0)
    return
  ops = ops + 1
  const req = net.settle(activeReqId)
  if (!req) return
  activeReqId = 0
  if (aborted) {
    phase = "rejected_abort"
    return
  }
  validImageBlob = false
  phase = "rejected_error"
}

export function invAbortedNeverCreatesObjectUrl(): boolean {
  return !(aborted && objectUrlCreated && phase === "rejected_abort")
}

export function invFreshUrlNeverHitsContentEndpoint(): boolean {
  return phase !== "resolved_fresh_url" || !contentFetchStarted
}

export function invObjectUrlRequiresValidImageBlob(): boolean {
  return (
    !objectUrlCreated || (validImageBlob && phase === "resolved_object_url")
  )
}

export function invTerminalPhaseHasNoInFlightRequest(): boolean {
  if (
    phase === "resolved_fresh_url" ||
    phase === "resolved_object_url" ||
    phase === "rejected_abort" ||
    phase === "rejected_error"
  ) {
    return activeReqId === 0 && net.pendingCount() === 0
  }
  return true
}
