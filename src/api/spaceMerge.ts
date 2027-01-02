import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import type { Result } from "@/types/common"
import {
  DittoBackendError,
  getErrorStatus,
  isTerminalPollError,
  ResponseValidationError,
} from "@/types/errors"

// Space merge (DITTO-2669): fold one of your own Spaces into another one you
// own (or into your personal Space). The source Space is deleted; there is no
// undo. Both Spaces must belong to you personally: team Spaces are refused.
// An encrypted Space stays encrypted, and the Space it merges into becomes
// encrypted too (DITTO-3024).
//
//   GET  /api/v5/graphs/{app_id}/merge?into=main|<appId> → SpaceMergePreview
//   POST /api/v5/graphs/{app_id}/merge {into, confirmName, async} → SpaceMergeResult,
//        or 202 SpaceMergeStatus for a large Space, which merges as a job (DITTO-5038)
//   GET  /api/v5/space-merges/{id} → SpaceMergeStatus

/** The personal Space, as `into` names it. */
export const MERGE_INTO_MAIN = "main"

const count = z.number().int().nonnegative().catch(0)

export const SpaceMergeSummarySchema = z.object({
  memories: count,
  subjects: count,
  threads: count,
  files: count,
  agents: count,
  // Subjects the target already has: they are combined, not duplicated.
  sharedSubjects: count,
  encrypted: z.boolean().catch(false),
})
export type SpaceMergeSummary = z.infer<typeof SpaceMergeSummarySchema>

export const EMPTY_SPACE_MERGE_SUMMARY: SpaceMergeSummary = {
  memories: 0,
  subjects: 0,
  threads: 0,
  files: 0,
  agents: 0,
  sharedSubjects: 0,
  encrypted: false,
}

const SpaceMergeSideSchema = z.object({
  appId: z
    .string()
    .nullish()
    .transform((v) => v ?? ""),
  kgId: z.string().catch(""),
  name: z.string().catch(""),
  main: z.boolean().catch(false),
})

export const SpaceMergePreviewSchema = z.object({
  source: SpaceMergeSideSchema,
  target: SpaceMergeSideSchema,
  summary: SpaceMergeSummarySchema,
  blocked: z
    .string()
    .nullish()
    .transform((v) => v || undefined),
})

export const MergeCountsSchema = z.object({
  memories: count,
  subjects: count,
  subjectsCombined: count,
  duplicatesSkipped: count,
  threads: count,
  agents: count,
  files: count,
})

const SpaceMergeResultSchema = z.object({
  target: SpaceMergeSideSchema,
  moved: MergeCountsSchema,
})
export type SpaceMergeResult = z.infer<typeof SpaceMergeResultSchema>

const SpaceMergeStatusSchema = z.object({
  id: z.string().min(1),
  status: z.enum(["running", "completed", "failed"]),
  result: SpaceMergeResultSchema.nullish(),
  errorCode: z.string().nullish(),
})
type SpaceMergeStatus = z.infer<typeof SpaceMergeStatusSchema>

function spaceMergePath(sourceAppID: string): string {
  return `/api/v5/graphs/${encodeURIComponent(sourceAppID)}/merge`
}

export function spaceMergePreviewPath(
  sourceAppID: string,
  into: string
): string {
  return `${spaceMergePath(sourceAppID)}?into=${encodeURIComponent(into)}`
}

export interface MergeSpaceInput {
  sourceAppID: string
  /** "main" or the target Space's app id. */
  into: string
  /** The source Space's name, typed by the person. */
  confirmName: string
}

interface MergeSpaceOptions {
  /** The account that asked; following a merge stops when it is switched. */
  userID?: string
  /** The server merges this one as a job, which can take several minutes. */
  onQueued?: () => void
  wait?: (ms: number) => Promise<void>
}

const POLL_FIRST_MS = 2_000
const POLL_MAX_MS = 10_000
/** Failed reads in a row, about five minutes, before the app stops asking. */
const POLL_MAX_FAILURES = 30

const wait = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms))

/** Merge a Space, following the server's job to its end when it is a large one. */
export async function mergeSpace(
  input: MergeSpaceInput,
  options: MergeSpaceOptions = {}
): Promise<Result<SpaceMergeResult>> {
  const answer = await fetchDittoAPI(
    spaceMergePath(input.sourceAppID),
    z.union([SpaceMergeStatusSchema, SpaceMergeResultSchema]),
    {
      method: "POST",
      body: { into: input.into, confirmName: input.confirmName, async: true },
      expectedUserID: options.userID,
    }
  )
  if (answer.err) return { err: answer.err }
  const ok = answer.ok as SpaceMergeStatus | SpaceMergeResult | undefined
  // An empty answer says nothing about the merge.
  if (!ok) return { err: mergeError(500, "space_merge_status_unavailable") }
  if (!("status" in ok)) return { ok }
  options.onQueued?.()
  return followSpaceMerge(ok, options)
}

async function followSpaceMerge(
  first: SpaceMergeStatus,
  options: MergeSpaceOptions
): Promise<Result<SpaceMergeResult>> {
  let merge = first
  let delay = POLL_FIRST_MS
  let failures = 0
  while (merge.status === "running") {
    await (options.wait ?? wait)(delay)
    delay = Math.min(delay * 1.5, POLL_MAX_MS)
    const next = await fetchDittoAPI(
      `/api/v5/space-merges/${encodeURIComponent(first.id)}`,
      SpaceMergeStatusSchema,
      { expectedUserID: options.userID }
    )
    if (!next.err && next.ok) {
      merge = next.ok as SpaceMergeStatus
      failures = 0
      continue
    }
    failures++
    if (next.err?.name === "AbortError") return { err: next.err }
    // The merge goes on without the app, so a lost connection or a server
    // restart only delays the answer. A refusal, or an answer this version
    // can't read, will not change.
    if (
      failures >= POLL_MAX_FAILURES ||
      isTerminalPollError(next.err) ||
      next.err instanceof ResponseValidationError
    )
      return {
        err: mergeError(
          getErrorStatus(next.err) ?? 500,
          "space_merge_status_unavailable"
        ),
      }
  }
  if (merge.status === "completed" && merge.result) return { ok: merge.result }
  return {
    err:
      merge.status === "failed"
        ? mergeError(409, merge.errorCode || "space_merge_failed")
        : mergeError(500, "space_merge_status_unavailable"),
  }
}

/** The error the merge request would have answered with, had it waited. */
function mergeError(status: number, code: string): Error {
  return new DittoBackendError({ status, code, message: code })
}
