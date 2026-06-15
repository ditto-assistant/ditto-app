import { z } from "zod"

// Discriminated union for proper TypeScript narrowing
export type Result<T> = { ok: T; err?: never } | { ok?: never; err: Error }

// Add UpdateServiceState to common types
export interface UpdateServiceState {
  status:
    | "idle"
    | "update-available"
    | "update-ready"
    | "update-error"
    | "outdated"
  updateVersion?: string
  currentVersion: string
  lastCheckedVersion?: string
  needsRefresh: boolean
  justUpdated: boolean
}

// Add window interfaces
declare global {
  interface Window {
    __updateSW?: (reloadPage?: boolean) => void
    lazyLoadErrorHandler?: (error: Error) => boolean
  }
}

export const SubjectSchema = z.object({
  id: z.string(),
  subjectText: z.string(),
  description: z.string().nullable().optional(),
  isKeySubject: z.boolean().optional(),
  similarity: z.number().optional(),
  pairCount: z.number().optional(),
  // True while the subject exists but its graph edges haven't been built yet —
  // it is still "ingesting" into the atlas. Absent/false once edges are built.
  pending: z.boolean().optional(),
  // True when this subject is the canonical survivor of a merge: one or more
  // other subjects were consolidated into it (by a "dream" or a manual merge).
  // mergedConcepts is how many prior subjects are recorded in its lineage.
  isMerged: z.boolean().optional(),
  mergedConcepts: z.number().optional(),
})

export type Subject = z.infer<typeof SubjectSchema>

export const SubjectSearchResultSchema = z.object({
  results: z.array(SubjectSchema),
  metadata: z.object({
    query: z.string(),
    topK: z.number(),
    minSimilarity: z.number(),
  }),
})

export type SubjectSearchResult = z.infer<typeof SubjectSearchResultSchema>
