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
    __updateSW?: (reason?: "consent" | "recovery") => void | Promise<void>
    /** Set once the app has rendered; index.html's boot guard reads it. */
    __dittoBooted?: boolean
    /** Receives chunk errors that index.html caught after boot. */
    __dittoStaleChunk?: (error: unknown) => void
    /** index.html: drop cached builds, ask the worker for the deploy, reload. */
    __dittoResetCachedBuild?: () => void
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
  // The viewer's own mark on a subject the response still includes: "hidden"
  // (shown because the list asked for hidden subjects) or "locked" (shown
  // because this tab is unlocked). Absent for ordinary subjects.
  privacy: z.enum(["hidden", "locked"]).optional(),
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
