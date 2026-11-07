import type { AttachmentUploadSnapshot } from "@/lib/attachmentUploads"

/**
 * Where a composer's attachment set stands, for the one-line summary beside
 * the chips (FB-84). The most actionable state wins: a failure needs the
 * user, then an outage, then work in progress, then "ready". `deferred` means
 * no upload runs before Send because AI-processing consent is not yet given.
 */
export type AttachmentUploadSummary = {
  kind: "failed" | "waiting-online" | "uploading" | "ready" | "deferred"
  total: number
  ready: number
  failed: number
}

export function summarizeAttachmentUploads(
  states: ReadonlyArray<AttachmentUploadSnapshot | undefined>,
  options: { deferred: boolean }
): AttachmentUploadSummary | null {
  const total = states.length
  if (total === 0) return null
  let ready = 0
  let failed = 0
  let offline = 0
  let tracked = 0
  for (const state of states) {
    if (!state) continue
    tracked += 1
    if (state.status === "ready") ready += 1
    else if (state.status === "failed") failed += 1
    else if (state.status === "waiting-online") offline += 1
  }
  if (tracked === 0) {
    // Nothing is tracked: either uploads wait for Send (no consent) or this
    // composer never uploads ahead (Temporary Chat, code task). Only the
    // first is worth a line; the second has nothing to report.
    return options.deferred ? { kind: "deferred", total, ready, failed } : null
  }
  const kind: AttachmentUploadSummary["kind"] =
    failed > 0
      ? "failed"
      : offline > 0
        ? "waiting-online"
        : ready === total
          ? "ready"
          : "uploading"
  return { kind, total, ready, failed }
}
