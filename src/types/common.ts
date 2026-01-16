import { z } from "zod"

// Discriminated union for proper TypeScript narrowing
export type Result<T> = { ok: T; err?: never } | { ok?: never; err: string }
export function unwrapResult<T>(rp: Promise<Result<T>>) {
  return async () => {
    const result = await rp
    if (result.err) throw new Error(result.err)
    if (!result.ok) throw new Error("No data returned")
    return result.ok
  }
}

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
