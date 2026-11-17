import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import type { Result } from "@/types/common"

// Space merge (DITTO-2669): fold one of your own Spaces into another one you
// own (or into your personal Space). The source Space is deleted; there is no
// undo. Both Spaces must belong to you personally: team Spaces and encrypted
// Spaces are refused.
//
//   GET  /api/v5/graphs/{app_id}/merge?into=main|<appId> → SpaceMergePreview
//   POST /api/v5/graphs/{app_id}/merge {into, confirmName} → SpaceMergeResult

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
  // Space templates published from the source that cannot follow it (into
  // the personal Space, or into a Space that publishes its own) and are
  // deleted with it. Older backends omit it, which reads as 0.
  templatesDeleted: count,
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
  templatesDeleted: 0,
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

export async function mergeSpace(
  input: MergeSpaceInput
): Promise<Result<SpaceMergeResult>> {
  return fetchDittoAPI(
    spaceMergePath(input.sourceAppID),
    SpaceMergeResultSchema,
    {
      method: "POST",
      body: { into: input.into, confirmName: input.confirmName },
    }
  )
}
